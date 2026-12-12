import { and, desc, eq, ilike, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { memoryRecords } from "@/db/schema";
import { getSettings } from "@/core/config";
import { AppError, notFound } from "@/core/errors";
import { bus } from "@/modules/events/bus";
import { cosine, embedTexts } from "@/modules/models/manager";
import { keywordScore, normalize } from "@/lib/text";

export type MemoryType = "episodic" | "semantic" | "procedural" | "profile";
export const MEMORY_TYPES: MemoryType[] = ["episodic", "semantic", "procedural", "profile"];
export type MemoryRow = typeof memoryRecords.$inferSelect;

export interface MemoryCandidate {
  type: MemoryType;
  content: string;
  sourceIds?: string[];
  confidence?: number;
  importance?: number;
  tags?: string[];
  pinned?: boolean;
  /** Slot key (e.g. "name"): a new value for the same slot supersedes the old one. */
  key?: string;
}

const strip = (r: MemoryRow) => {
  const { embedding: _e, ...rest } = r;
  void _e;
  return rest;
};

export async function listMemory(opts: { type?: string; q?: string; status?: string } = {}) {
  const conds = [eq(memoryRecords.status, opts.status ?? "active")];
  if (opts.type && MEMORY_TYPES.includes(opts.type as MemoryType)) conds.push(eq(memoryRecords.type, opts.type));
  if (opts.q) conds.push(ilike(memoryRecords.content, `%${opts.q}%`));
  const rows = await db
    .select()
    .from(memoryRecords)
    .where(and(...conds))
    .orderBy(desc(memoryRecords.pinned), desc(memoryRecords.updatedAt))
    .limit(500);
  return rows.map(strip);
}

/**
 * Saves a candidate: policy check -> duplicate check -> contradiction check -> store.
 * Returns null when the type is disabled by the user or the record is a duplicate.
 */
export async function saveMemory(c: MemoryCandidate, opts: { force?: boolean } = {}) {
  const s = await getSettings();
  const content = c.content.trim().replace(/\s+/g, " ");
  if (!content || content.length > 600) return null;
  if (!opts.force && (!s.memory.enabled || s.memory.disabledTypes.includes(c.type))) return null;

  const [emb] = await embedTexts([content]);
  const active = await db
    .select()
    .from(memoryRecords)
    .where(and(eq(memoryRecords.status, "active"), eq(memoryRecords.type, c.type)));

  // Duplicate check
  const norm = normalize(content);
  const dup = active.find((r) => normalize(r.content) === norm || cosine(r.embedding, emb) > 0.93);
  if (dup) {
    await db
      .update(memoryRecords)
      .set({
        confidence: Math.min(1, dup.confidence + 0.05),
        importance: Math.max(dup.importance, c.importance ?? 0),
        sourceIds: Array.from(new Set([...dup.sourceIds, ...(c.sourceIds ?? [])])),
        updatedAt: new Date(),
      })
      .where(eq(memoryRecords.id, dup.id));
    return null;
  }

  // Contradiction check: same slot key, different value -> archive the old one.
  const tags = [...(c.tags ?? [])];
  if (c.key) {
    tags.push(`key:${c.key}`);
    const old = active.filter((r) => r.tags.includes(`key:${c.key}`));
    for (const o of old) {
      await db.update(memoryRecords).set({ status: "archived", updatedAt: new Date() }).where(eq(memoryRecords.id, o.id));
      tags.push("supersedes");
    }
  }

  const [row] = await db
    .insert(memoryRecords)
    .values({
      type: c.type,
      content,
      sourceIds: c.sourceIds ?? [],
      confidence: c.confidence ?? 0.6,
      importance: c.importance ?? 0.5,
      pinned: c.pinned ?? false,
      tags: Array.from(new Set(tags)),
      embedding: emb,
    })
    .returning();
  void bus.emit("memory.record.created", { id: row.id, type: row.type });
  return strip(row);
}

/** Upserts the single episodic summary of a conversation. */
export async function upsertEpisode(conversationId: string, content: string, sourceIds: string[]) {
  const tag = `conv:${conversationId}`;
  const rows = await db.select().from(memoryRecords).where(eq(memoryRecords.type, "episodic"));
  const existing = rows.find((r) => r.tags.includes(tag));
  if (existing) {
    if (existing.content !== content) {
      await db.update(memoryRecords).set({ content, updatedAt: new Date() }).where(eq(memoryRecords.id, existing.id));
    }
    return;
  }
  await saveMemory({ type: "episodic", content, sourceIds, importance: 0.3, confidence: 0.8, tags: [tag] });
}

export async function updateMemory(
  id: string,
  patch: { content?: string; type?: string; pinned?: boolean; importance?: number; tags?: string[]; status?: string },
) {
  const set: Partial<typeof memoryRecords.$inferInsert> = { updatedAt: new Date() };
  if (patch.content !== undefined) {
    const content = patch.content.trim();
    if (!content) throw new AppError("Content cannot be empty");
    set.content = content;
    set.embedding = (await embedTexts([content]))[0];
  }
  if (patch.type !== undefined) {
    if (!MEMORY_TYPES.includes(patch.type as MemoryType)) throw new AppError("Invalid memory type");
    set.type = patch.type;
  }
  if (patch.pinned !== undefined) set.pinned = !!patch.pinned;
  if (patch.importance !== undefined) set.importance = Math.min(1, Math.max(0, Number(patch.importance)));
  if (patch.tags !== undefined) set.tags = patch.tags;
  if (patch.status !== undefined) set.status = patch.status === "archived" ? "archived" : "active";
  const [row] = await db.update(memoryRecords).set(set).where(eq(memoryRecords.id, id)).returning();
  if (!row) throw notFound("Memory record");
  void bus.emit("memory.record.updated", { id });
  return strip(row);
}

export async function deleteMemory(id: string) {
  const rows = await db.delete(memoryRecords).where(eq(memoryRecords.id, id)).returning({ id: memoryRecords.id });
  if (!rows.length) throw notFound("Memory record");
}

export interface MemoryHit {
  id: string;
  type: string;
  content: string;
  score: number;
}

/** Hybrid retrieval: vector similarity + keywords + importance + recency/pinned boost. */
export async function searchMemory(query: string, limit = 5, opts: { touch?: boolean; minScore?: number } = {}): Promise<MemoryHit[]> {
  const rows = await db.select().from(memoryRecords).where(eq(memoryRecords.status, "active"));
  if (!rows.length || !query.trim()) return [];
  const [q] = await embedTexts([query]);
  const now = Date.now();
  const scored = rows
    .map((r) => {
      const sem = Math.max(0, cosine(r.embedding, q));
      const kw = keywordScore(query, r.content);
      const ageDays = (now - r.updatedAt.getTime()) / 86_400_000;
      const recency = Math.exp(-ageDays / 60);
      let score = 0.45 * sem + 0.35 * kw + 0.1 * r.importance + 0.1 * recency;
      if (sem < 0.15 && kw === 0) score = 0; // no topical relation at all
      if (r.pinned && score > 0) score += 0.15;
      return { r, score };
    })
    .filter((x) => x.score >= (opts.minScore ?? 0.22))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  if (opts.touch && scored.length) {
    for (const { r } of scored) {
      await db
        .update(memoryRecords)
        .set({ lastAccessedAt: new Date(), accessCount: sql`${memoryRecords.accessCount} + 1` })
        .where(eq(memoryRecords.id, r.id));
    }
  }
  return scored.map(({ r, score }) => ({ id: r.id, type: r.type, content: r.content, score }));
}

/** Pinned + profile records are always relevant for personalisation. */
export async function getProfileRecords(limit = 8): Promise<MemoryHit[]> {
  const rows = await db
    .select()
    .from(memoryRecords)
    .where(and(eq(memoryRecords.status, "active"), eq(memoryRecords.type, "profile")))
    .orderBy(desc(memoryRecords.pinned), desc(memoryRecords.importance))
    .limit(limit);
  return rows.map((r) => ({ id: r.id, type: r.type, content: r.content, score: 1 }));
}

/** Forgetting: archives old, low-importance, unpinned, rarely used records. */
export async function forgetSweep() {
  const s = await getSettings();
  const cutoff = new Date(Date.now() - s.memory.forgetAfterDays * 86_400_000);
  const res = await db
    .update(memoryRecords)
    .set({ status: "archived", updatedAt: new Date() })
    .where(
      and(
        eq(memoryRecords.status, "active"),
        eq(memoryRecords.pinned, false),
        lt(memoryRecords.importance, 0.5),
        lt(memoryRecords.updatedAt, cutoff),
        lt(memoryRecords.accessCount, 3),
      ),
    )
    .returning({ id: memoryRecords.id });
  return res.length;
}

export async function memoryStats() {
  const rows = await db
    .select({ type: memoryRecords.type, status: memoryRecords.status, n: sql<number>`count(*)::int` })
    .from(memoryRecords)
    .groupBy(memoryRecords.type, memoryRecords.status);
  const active = rows.filter((r) => r.status === "active");
  return {
    total: active.reduce((s, r) => s + r.n, 0),
    archived: rows.filter((r) => r.status === "archived").reduce((s, r) => s + r.n, 0),
    byType: Object.fromEntries(active.map((r) => [r.type, r.n])),
  };
}
