import path from "node:path";
import { mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import {
  agents, conversations, customModels, datasets, documents, evalRuns, feedback, memoryRecords, messages, settings,
} from "@/db/schema";
import { DATA_DIR } from "@/core/logger";

/** Logical backup of all user-owned data (embeddings are excluded; they can be rebuilt). */
export async function exportBackup() {
  const mem = (await db.select().from(memoryRecords)).map(({ embedding: _e, ...r }) => (void _e, r));
  return {
    format: "local-ai-core-backup",
    version: 1,
    createdAt: new Date().toISOString(),
    data: {
      settings: await db.select().from(settings),
      conversations: await db.select().from(conversations),
      messages: await db.select().from(messages),
      memory: mem,
      documents: await db.select().from(documents),
      feedback: await db.select().from(feedback),
      datasets: await db.select().from(datasets),
      evalRuns: await db.select().from(evalRuns),
      agents: await db.select().from(agents),
      customModels: await db.select().from(customModels),
    },
  };
}

export async function writeBackupFile() {
  const dir = path.join(DATA_DIR, "backups");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(file, JSON.stringify(await exportBackup()));
  const files = (await readdir(dir)).filter((f) => f.startsWith("backup-")).sort();
  for (const old of files.slice(0, Math.max(0, files.length - 7))) await unlink(path.join(dir, old)).catch(() => undefined);
  return file;
}

export async function listBackups() {
  const dir = path.join(DATA_DIR, "backups");
  try {
    return (await readdir(dir)).filter((f) => f.startsWith("backup-")).sort().reverse();
  } catch {
    return [];
  }
}

/** Data-integrity checks: orphaned rows that should never exist. */
export async function integrityCheck() {
  const q = async (query: ReturnType<typeof sql>) => Number(((await db.execute(query)).rows[0] as { n: number }).n);
  const orphanChunks = await q(sql`select count(*)::int as n from chunks c left join documents d on d.id = c.document_id where d.id is null`);
  const orphanMessages = await q(sql`select count(*)::int as n from messages m left join conversations c on c.id = m.conversation_id where c.id is null`);
  const unindexed = await q(sql`select count(*)::int as n from documents where status = 'indexed' and chunk_count = 0`);
  return { ok: orphanChunks + orphanMessages + unindexed === 0, orphanChunks, orphanMessages, unindexed };
}
