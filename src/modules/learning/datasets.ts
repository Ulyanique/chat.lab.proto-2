import { desc, eq, max } from "drizzle-orm";
import { db } from "@/db";
import { datasets, feedback, messages, type DatasetPair } from "@/db/schema";
import { AppError, notFound } from "@/core/errors";
import { normalize } from "@/lib/text";
import { bus } from "@/modules/events/bus";

function bucket(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
  return h % 10;
}

/**
 * Dataset Builder. Only explicitly rated material is used — never whole conversations:
 *  - answers rated "good" that came from a real language model
 *  - user corrections (prompt -> corrected answer)
 * Then: quality filter -> dedupe -> deterministic train/validation split -> new version.
 */
export async function buildDataset(name?: string) {
  const rows = await db
    .select({
      messageId: messages.id,
      convId: messages.conversationId,
      createdAt: messages.createdAt,
      content: messages.content,
      meta: messages.meta,
      rating: feedback.rating,
      correction: feedback.correction,
    })
    .from(feedback)
    .innerJoin(messages, eq(messages.id, feedback.messageId));

  const candidates: DatasetPair[] = [];
  let rejected = 0;
  for (const r of rows) {
    const [history] = await Promise.all([
      db.select({ role: messages.role, content: messages.content, createdAt: messages.createdAt }).from(messages).where(eq(messages.conversationId, r.convId)),
    ]);
    const prompt = history
      .filter((m) => m.role === "user" && m.createdAt < r.createdAt)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]?.content;
    if (!prompt) {
      rejected++;
      continue;
    }
    if (r.correction) {
      candidates.push({ prompt, response: r.correction, source: "correction", messageId: r.messageId });
    } else if (r.rating > 0 && r.meta.provider && r.meta.provider !== "builtin" && !r.meta.aborted && !r.meta.error) {
      candidates.push({ prompt, response: r.content, source: "positive", messageId: r.messageId });
    } else rejected++;
  }

  const seen = new Set<string>();
  const clean: DatasetPair[] = [];
  for (const c of candidates) {
    const ok = c.prompt.trim().length >= 5 && c.response.trim().length >= 20 && c.response.length <= 8000 && c.prompt.length <= 8000;
    const key = normalize(c.prompt) + "||" + normalize(c.response);
    if (!ok || seen.has(key)) {
      rejected++;
      continue;
    }
    seen.add(key);
    clean.push(c);
  }
  if (!clean.length) {
    throw new AppError(
      "No eligible examples yet. Rate answers from a real language model with 👍 or provide corrections (the built-in responder is excluded).",
      422,
      "no_data",
    );
  }

  const validation = clean.length >= 5 ? clean.filter((c) => bucket(c.messageId) === 0) : [];
  const train = clean.filter((c) => !validation.includes(c));
  const [{ v }] = await db.select({ v: max(datasets.version) }).from(datasets);
  const version = (v ?? 0) + 1;
  const [row] = await db
    .insert(datasets)
    .values({
      version,
      name: name?.trim() || `dataset-v${version}`,
      train,
      validation,
      stats: { total: clean.length, train: train.length, validation: validation.length, rejected, corrections: clean.filter((c) => c.source === "correction").length },
    })
    .returning({ id: datasets.id, version: datasets.version });
  void bus.emit("learning.dataset.created", { datasetId: row.id, version: row.version });
  return row;
}

export async function exportDatasetJsonl(id: string, split: "train" | "validation") {
  const [d] = await db.select().from(datasets).where(eq(datasets.id, id));
  if (!d) throw notFound("Dataset");
  const pairs = split === "train" ? d.train : d.validation;
  return pairs
    .map((p) => JSON.stringify({ messages: [{ role: "user", content: p.prompt }, { role: "assistant", content: p.response }] }))
    .join("\n");
}

export async function deleteDataset(id: string) {
  await db.delete(datasets).where(eq(datasets.id, id));
}

export async function latestDataset() {
  const [d] = await db.select().from(datasets).orderBy(desc(datasets.version)).limit(1);
  return d ?? null;
}
