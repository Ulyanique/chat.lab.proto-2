import { desc, eq, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { chunks, documents, knowledgeRelations } from "@/db/schema";
import { getSettings } from "@/core/config";
import { AppError, notFound } from "@/core/errors";
import { bus } from "@/modules/events/bus";
import { cosine, embedTexts } from "@/modules/models/manager";
import { PRIORITY, enqueue } from "@/modules/scheduler/scheduler";
import { keywordScore } from "@/lib/text";
import { chunkText } from "./chunker";
import { extractText } from "./extract";
import { extractWikipediaArticle } from "./wikipedia";

export async function importDocument(input: { title?: string; filename?: string; mime?: string; buffer?: Buffer; text?: string; sourceUrl?: string }) {
  let text = input.text ?? "";
  const filename = input.filename ?? null;
  if (input.buffer) text = await extractText(filename ?? "file.txt", input.buffer);
  text = text.replace(/\u0000/g, "").trim();
  if (!text) throw new AppError("Document is empty or no text could be extracted", 422, "empty");
  const wiki = input.buffer && /\.html?$/i.test(filename ?? "")
    ? extractWikipediaArticle(input.buffer.toString("utf8"), input.sourceUrl)
    : null;
  const title = (input.title || wiki?.title || filename || text.slice(0, 60)).trim();
  const doc = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(documents)
      .values({
        title,
        filename,
        mime: input.mime ?? null,
        size: input.buffer?.length ?? Buffer.byteLength(text),
        content: text,
        sourceUrl: wiki?.sourceUrl ?? input.sourceUrl ?? null,
        status: "pending",
      })
      .returning({ id: documents.id, title: documents.title, status: documents.status });
    if (wiki?.links.length) {
      await tx.insert(knowledgeRelations).values(wiki.links.map((link) => ({
        documentId: created.id,
        subject: wiki.title,
        predicate: "links_to",
        object: link.title,
        evidence: link.evidence,
      })));
    }
    return { ...created, relationCount: wiki?.links.length ?? 0 };
  });
  void bus.emit("knowledge.document.imported", { documentId: doc.id });
  return doc;
}

export async function queueIndex(documentId: string) {
  await enqueue("knowledge.index", { documentId }, { priority: PRIORITY.indexing, dedupeKey: `index:${documentId}` });
}

/** Document -> chunks -> embeddings -> vector index. */
export async function indexDocument(documentId: string) {
  const [doc] = await db.select().from(documents).where(eq(documents.id, documentId));
  if (!doc) return { skipped: true };
  const s = await getSettings();
  await db.update(documents).set({ status: "indexing", error: null }).where(eq(documents.id, documentId));
  try {
    const parts = chunkText(doc.content, s.knowledge.chunkSize, s.knowledge.chunkOverlap);
    await db.delete(chunks).where(eq(chunks.documentId, documentId));
    for (let i = 0; i < parts.length; i += 16) {
      const batch = parts.slice(i, i + 16);
      const vectors = await embedTexts(batch);
      await db.insert(chunks).values(batch.map((content, j) => ({ documentId, idx: i + j, content, embedding: vectors[j] })));
    }
    await db.update(documents).set({ status: "indexed", chunkCount: parts.length }).where(eq(documents.id, documentId));
    void bus.emit("knowledge.index.completed", { documentId, chunks: parts.length });
    return { chunks: parts.length };
  } catch (e) {
    await db
      .update(documents)
      .set({ status: "error", error: e instanceof Error ? e.message : String(e) })
      .where(eq(documents.id, documentId));
    throw e;
  }
}

export async function listDocuments() {
  return db
    .select({
      id: documents.id,
      title: documents.title,
      filename: documents.filename,
      mime: documents.mime,
      sourceUrl: documents.sourceUrl,
      size: documents.size,
      status: documents.status,
      error: documents.error,
      chunkCount: documents.chunkCount,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .orderBy(desc(documents.createdAt));
}

export async function getDocument(id: string) {
  const [doc] = await db.select().from(documents).where(eq(documents.id, id));
  if (!doc) throw notFound("Document");
  const { rawContent, ...publicFields } = doc;
  void rawContent;
  return { ...publicFields, content: doc.content.slice(0, 20_000) };
}

export async function deleteDocument(id: string) {
  const r = await db.delete(documents).where(eq(documents.id, id)).returning({ id: documents.id });
  if (!r.length) throw notFound("Document");
}

export interface KnowledgeHit {
  documentId: string;
  title: string;
  chunkIndex: number;
  score: number;
  text: string;
}

/** Hybrid semantic + keyword search over the knowledge base (never touches personal memory). */
export async function searchKnowledge(query: string, topK = 4, minScore = 0.2): Promise<KnowledgeHit[]> {
  if (!query.trim()) return [];
  const rows = await db
    .select({
      documentId: chunks.documentId,
      idx: chunks.idx,
      content: chunks.content,
      embedding: chunks.embedding,
      title: documents.title,
    })
    .from(chunks)
    .innerJoin(documents, eq(documents.id, chunks.documentId));
  if (!rows.length) return [];
  const [q] = await embedTexts([query]);
  return rows
    .map((r) => {
      const sem = Math.max(0, cosine(r.embedding, q));
      const kw = keywordScore(query, r.content);
      const score = 0.5 * sem + 0.5 * kw;
      return { documentId: r.documentId, title: r.title, chunkIndex: r.idx, text: r.content, score: kw === 0 && sem < 0.25 ? 0 : score };
    })
    .filter((h) => h.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/** Direct, source-backed article links. These edges mean "the page links to", not "this is true of". */
export async function searchKnowledgeGraph(entity: string, limit = 50) {
  const needle = entity.trim().slice(0, 180);
  if (!needle) return [];
  return db
    .select({
      id: knowledgeRelations.id,
      subject: knowledgeRelations.subject,
      predicate: knowledgeRelations.predicate,
      object: knowledgeRelations.object,
      evidence: knowledgeRelations.evidence,
      documentId: documents.id,
      sourceTitle: documents.title,
      sourceUrl: documents.sourceUrl,
    })
    .from(knowledgeRelations)
    .innerJoin(documents, eq(documents.id, knowledgeRelations.documentId))
    .where(or(
      sql`lower(${knowledgeRelations.subject}) = lower(${needle})`,
      sql`lower(${knowledgeRelations.object}) = lower(${needle})`,
    ))
    .orderBy(knowledgeRelations.subject, knowledgeRelations.object)
    .limit(Math.max(1, Math.min(limit, 100)));
}

export async function knowledgeStats() {
  const docs = await db.select({ status: documents.status, chunkCount: documents.chunkCount }).from(documents);
  return {
    documents: docs.length,
    chunks: docs.reduce((s, d) => s + d.chunkCount, 0),
    pending: docs.filter((d) => d.status === "pending" || d.status === "indexing").length,
    errors: docs.filter((d) => d.status === "error").length,
  };
}
