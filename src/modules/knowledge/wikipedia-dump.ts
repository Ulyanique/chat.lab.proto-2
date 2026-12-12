import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { chunks, documents, jobs, knowledgeImports, knowledgeRelations } from "@/db/schema";
import { PRIORITY } from "@/modules/scheduler/scheduler";
import { extractWikitextLinks, readMediaWikiDump, type MediaWikiPage } from "./mediawiki";
import { normalizeWikitext } from "./wikitext";

export interface WikipediaDumpOptions {
  file: string;
  dumpId: string;
  language: string;
  license: string;
  attribution: string;
  batchSize?: number;
  maxPages?: number;
  onProgress?: (state: { scanned: number; imported: number; skipped: number; lastPageId: string | null }) => void;
}

const MAX_BATCH_SIZE = 100;
const DEFAULT_BATCH_SIZE = 25;

function safeSourceUrl(language: string, title: string) {
  const host = `${language}.wikipedia.org`;
  const page = encodeURIComponent(title.replace(/ /g, "_"));
  return new URL(`/wiki/${page}`, `https://${host}`).href;
}

/**
 * Import a local, uncompressed MediaWiki pages-articles XML dump.
 * Checkpoint and documents commit together; resuming re-reads and skips page IDs up to that checkpoint.
 */
export async function importWikipediaDump(options: WikipediaDumpOptions) {
  const dumpId = options.dumpId.trim();
  const lockKey = createHash("sha256").update(dumpId).digest().readBigInt64BE(0).toString();
  const client = await pool.connect();
  let locked = false;
  try {
    const result = await client.query<{ locked: boolean }>("select pg_try_advisory_lock($1::bigint) as locked", [lockKey]);
    if (!result.rows[0]?.locked) throw new Error(`Dump import ${dumpId} is already running in another process`);
    locked = true;
    return await runWikipediaDump(options);
  } finally {
    try {
      if (locked) await client.query("select pg_advisory_unlock($1::bigint)", [lockKey]);
    } finally {
      client.release();
    }
  }
}

/** One-time upgrade for completed imports made before normalized text/rawContent were split. */
async function normalizeLegacyDocuments(importId: string) {
  let normalized = 0;
  for (;;) {
    const legacy = await db.select({ id: documents.id, sourcePageId: documents.sourcePageId, raw: documents.content })
      .from(documents)
      .where(and(eq(documents.sourceImportId, importId), isNull(documents.rawContent)))
      .orderBy(asc(documents.sourcePageId))
      .limit(DEFAULT_BATCH_SIZE);
    if (!legacy.length) return normalized;
    await db.transaction(async (tx) => {
      const ids = legacy.map((doc) => doc.id);
      await tx.delete(chunks).where(inArray(chunks.documentId, ids));
      for (const doc of legacy) {
        await tx.update(documents)
          .set({ rawContent: doc.raw, content: normalizeWikitext(doc.raw), status: "pending", chunkCount: 0 })
          .where(and(eq(documents.id, doc.id), isNull(documents.rawContent)));
      }
      await tx.insert(jobs).values({
        type: "knowledge.index.batch",
        priority: PRIORITY.indexing,
        payload: { importId, documentIds: ids },
        dedupeKey: `wiki-normalize:${importId}:${legacy[0].sourcePageId ?? legacy[0].id}`,
      }).onConflictDoNothing({ target: jobs.dedupeKey });
    });
    normalized += legacy.length;
  }
}

async function runWikipediaDump(options: WikipediaDumpOptions) {
  const file = path.resolve(options.file);
  const dumpId = options.dumpId.trim();
  const language = options.language.toLowerCase();
  const license = options.license.trim();
  const attribution = options.attribution.trim();
  const batchSize = Math.max(1, Math.min(options.batchSize ?? DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE));
  const maxPages = options.maxPages && options.maxPages > 0 ? Math.floor(options.maxPages) : null;

  if (!dumpId || dumpId.length > 200) throw new Error("--dump-id is required (max 200 characters)");
  if (!/^[a-z][a-z0-9-]{0,15}$/.test(language)) throw new Error("--language must be a Wikipedia language code such as en or zh-min-nan");
  if (!license || !attribution) throw new Error("--license and --attribution are required; verify the source's terms before importing");
  if (!file.toLowerCase().endsWith(".xml")) throw new Error("Expected an uncompressed .xml dump; decompress .bz2 files before importing");

  const info = await stat(file);
  if (!info.isFile()) throw new Error("Dump path must be a regular file");
  const identity = {
    filename: path.basename(file),
    fileSize: String(info.size),
    fileMtimeMs: String(info.mtimeMs),
    language,
    license,
    attribution,
  };
  let [record] = await db.select().from(knowledgeImports).where(eq(knowledgeImports.dumpId, dumpId));
  if (record) {
    for (const key of Object.keys(identity) as (keyof typeof identity)[]) {
      if (record[key] !== identity[key]) {
        throw new Error(`Dump ${dumpId} does not match the recorded ${key}; use a new --dump-id for a different file or provenance`);
      }
    }
    if (record.status === "completed") {
      const normalized = await normalizeLegacyDocuments(record.id);
      return { id: record.id, status: record.status, imported: record.importedPages, skipped: record.skippedPages, sha256: record.sha256, resumed: false, normalized };
    }
    [record] = await db.update(knowledgeImports)
      .set({ status: "running", error: null, updatedAt: new Date() })
      .where(eq(knowledgeImports.id, record.id))
      .returning();
  } else {
    [record] = await db.insert(knowledgeImports)
      .values({ dumpId, ...identity })
      .returning();
  }

  const importId = record.id;
  const resumeAfter = record.lastPageId ? BigInt(record.lastPageId) : null;
  const hash = createHash("sha256");
  let lastSeen: bigint | null = null;
  let checkpoint: string | null = record.lastPageId;
  let scanCount = 0;
  let batchScanned = 0;
  let batchSkipped = 0;
  let importedThisRun = 0;
  let skippedThisRun = 0;
  let stoppedAtLimit = false;
  let batch: MediaWikiPage[] = [];

  const flush = async () => {
    if (!checkpoint || (!batch.length && !batchScanned)) return;
    const currentBatch = batch;
    const skipped = batchSkipped;
    const throughPage = checkpoint;
    batch = [];
    batchSkipped = 0;
    batchScanned = 0;

    const inserted = await db.transaction(async (tx) => {
      const docs = currentBatch.length
        ? await tx.insert(documents).values(currentBatch.map((page) => ({
            title: page.title,
            filename: `${dumpId}:${page.pageId}`,
            mime: "text/x-wiki",
            size: Buffer.byteLength(page.text),
            content: normalizeWikitext(page.text),
            rawContent: page.text,
            sourceUrl: safeSourceUrl(language, page.title),
            sourceKind: "wikipedia_dump",
            sourceImportId: importId,
            sourcePageId: page.pageId,
            revisionId: page.revisionId,
            revisionTimestamp: page.revisionTimestamp,
            license,
            attribution,
            status: "pending",
          })))
            .onConflictDoNothing({ target: [documents.sourceImportId, documents.revisionId] })
            .returning({ id: documents.id, revisionId: documents.revisionId })
        : [];

      const pageByRevision = new Map(currentBatch.map((page) => [page.revisionId, page]));
      const relations = docs.flatMap((doc) => {
        const page = pageByRevision.get(doc.revisionId ?? "");
        if (!page) return [];
        return extractWikitextLinks(page.text, page.title).map((link) => ({
          documentId: doc.id,
          subject: page.title,
          predicate: "links_to",
          object: link.title,
          evidence: link.evidence,
        }));
      });
      for (let offset = 0; offset < relations.length; offset += 1000) {
        await tx.insert(knowledgeRelations).values(relations.slice(offset, offset + 1000));
      }

      // Persist the job in the same transaction as the source rows and resume checkpoint.
      if (docs.length) {
        const ids = docs.map((doc) => doc.id);
        await tx.insert(jobs).values({
          type: "knowledge.index.batch",
          priority: PRIORITY.indexing,
          payload: { importId, documentIds: ids },
          dedupeKey: `wiki-index:${importId}:${throughPage}`,
        }).onConflictDoNothing({ target: jobs.dedupeKey });
      }

      // Counters and checkpoint advance atomically with the documents and index job.
      await tx.execute(sql`update knowledge_imports
        set imported_pages = imported_pages + ${docs.length},
            skipped_pages = skipped_pages + ${skipped},
            last_page_id = ${throughPage},
            updated_at = now()
        where id = ${importId}`);
      return docs.length;
    });
    importedThisRun += inserted;
    skippedThisRun += skipped;
    options.onProgress?.({
      scanned: scanCount,
      imported: record.importedPages + importedThisRun,
      skipped: record.skippedPages + skippedThisRun,
      lastPageId: checkpoint,
    });
  };

  try {
    for await (const page of readMediaWikiDump(file, (chunk) => hash.update(chunk))) {
      if (!/^\d+$/.test(page.pageId)) throw new Error("Encountered a MediaWiki page without a numeric page ID");
      const currentId = BigInt(page.pageId);
      if (lastSeen !== null && currentId <= lastSeen) {
        throw new Error("Pages are not in strictly increasing page-ID order; refusing an unsafe resume checkpoint");
      }
      lastSeen = currentId;
      if (resumeAfter !== null && currentId <= resumeAfter) continue;

      scanCount++;
      checkpoint = page.pageId;
      batchScanned++;
      if (page.namespace !== "0" || page.oversized || !page.title || !page.revisionId || !page.revisionTimestamp) {
        batchSkipped++;
      } else {
        batch.push(page);
      }

      if (batchScanned >= batchSize || (maxPages !== null && scanCount >= maxPages)) await flush();
      if (maxPages !== null && scanCount >= maxPages) {
        stoppedAtLimit = true;
        break;
      }
    }
    await flush();
    const sha256 = stoppedAtLimit ? null : hash.digest("hex");
    const [done] = await db.update(knowledgeImports)
      .set({ status: stoppedAtLimit ? "paused" : "completed", sha256, error: null, updatedAt: new Date() })
      .where(eq(knowledgeImports.id, importId))
      .returning({ importedPages: knowledgeImports.importedPages, skippedPages: knowledgeImports.skippedPages });
    return {
      id: importId,
      status: stoppedAtLimit ? "paused" : "completed",
      imported: done.importedPages,
      skipped: done.skippedPages,
      sha256,
      resumed: Boolean(resumeAfter),
      normalized: 0,
    };
  } catch (error) {
    await db.update(knowledgeImports)
      .set({ status: "failed", error: error instanceof Error ? error.message.slice(0, 2000) : String(error).slice(0, 2000), updatedAt: new Date() })
      .where(eq(knowledgeImports.id, importId));
    throw error;
  }
}
