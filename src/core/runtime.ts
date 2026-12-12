import { and, count, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { conversations, documents, messages } from "@/db/schema";
import { getSettings } from "./config";
import { createLogger } from "./logger";
import { setServiceStatus } from "./services";
import { bus } from "@/modules/events/bus";
import { PRIORITY, enqueue, registerJob, startScheduler, stopScheduler } from "@/modules/scheduler/scheduler";
import { startMonitoring, stopMonitoring } from "@/modules/monitoring/system";
import { seedAgents } from "@/modules/agents/engine";
import { extractFacts, llmExtract } from "@/modules/memory/extractor";
import { forgetSweep, saveMemory, upsertEpisode } from "@/modules/memory/service";
import { indexDocument, queueIndex } from "@/modules/knowledge/service";
import { analyzeExperience, queueAnalysis } from "@/modules/learning/feedback";
import { writeBackupFile } from "@/modules/system/backup";

const log = createLogger("core");
const g = globalThis as typeof globalThis & { __lacRuntime?: Promise<void> };

/** Core Service: wires modules together through the event bus and job scheduler. Idempotent. */
export function ensureRuntime(): Promise<void> {
  if (!g.__lacRuntime) {
    g.__lacRuntime = boot().catch((e) => {
      g.__lacRuntime = undefined; // allow retry (e.g. DB not ready yet)
      setServiceStatus("core", "error", e instanceof Error ? e.message : "boot failed");
      throw e;
    });
  }
  return g.__lacRuntime;
}

async function boot() {
  setServiceStatus("core", "starting");
  await seedAgents();

  // ---- job handlers (each belongs to one worker service) ----
  registerJob("memory.extract", {
    service: "memory-worker",
    handler: async (p) => {
      const s = await getSettings();
      if (!s.memory.enabled || !s.memory.autoExtract) return { skipped: "memory auto-extract disabled" };
      const userMessageId = String(p.userMessageId);
      const [msg] = await db.select().from(messages).where(eq(messages.id, userMessageId));
      if (!msg) return { skipped: "message gone" };
      // An edit can opt out while a job for the original prompt is still queued.
      if (msg.meta.skipMemoryExtraction) return { skipped: "memory disabled for prompt" };
      const candidates = [...extractFacts(msg.content), ...(await llmExtract(msg.content))];
      let saved = 0;
      for (const c of candidates) if (await saveMemory({ ...c, sourceIds: [msg.id] })) saved++;

      if (!s.memory.disabledTypes.includes("episodic")) {
        // The auto-generated conversation title can contain text from an opted-out prompt.
        const [history] = await db
          .select({ total: count(), optedOut: sql<boolean>`bool_or(${messages.meta} @> '{"skipMemoryExtraction":true}')` })
          .from(messages)
          .where(eq(messages.conversationId, msg.conversationId));
        if (history.total >= 4 && !history.optedOut) {
          const [conv] = await db.select().from(conversations).where(eq(conversations.id, msg.conversationId));
          if (conv) await upsertEpisode(conv.id, `Conversation "${conv.title}" (${history.total} messages)`, [msg.id]);
        }
      }
      return { candidates: candidates.length, saved };
    },
  });
  registerJob("memory.forget", { service: "memory-worker", handler: async () => ({ archived: await forgetSweep() }) });
  registerJob("knowledge.index", {
    service: "indexing-worker",
    handler: async (p) => (await indexDocument(String(p.documentId))) as Record<string, unknown>,
  });
  registerJob("knowledge.index.batch", {
    service: "indexing-worker",
    handler: async (p) => {
      const ids = Array.isArray(p.documentIds) ? p.documentIds.map(String) : [];
      for (const id of ids) await indexDocument(id);
      return { indexed: ids.length };
    },
  });
  registerJob("learning.analyze", { service: "learning-worker", handler: async () => ({ ...(await analyzeExperience()) }) });
  registerJob("system.backup", { service: "core", handler: async () => ({ file: await writeBackupFile() }) });

  // ---- event subscriptions (modules never call each other directly) ----
  bus.on("chat.response.generated", async ({ conversationId, userMessageId }) => {
    if (!userMessageId) return;
    await enqueue("memory.extract", { conversationId, userMessageId }, { priority: PRIORITY.memory, dedupeKey: `mem:${userMessageId}`, delayMs: 500 });
  });
  bus.on("knowledge.document.imported", async ({ documentId }) => queueIndex(documentId));
  bus.on("learning.feedback.received", async () => queueAnalysis());

  // ---- recover unfinished work after a restart ----
  const stuck = await db.select({ id: documents.id }).from(documents).where(and(inArray(documents.status, ["pending", "indexing"]), eq(documents.sourceKind, "upload")));
  for (const d of stuck) await queueIndex(d.id);

  await startScheduler();
  startMonitoring();
  for (const id of ["chat", "memory-worker", "indexing-worker", "learning-worker", "model-worker"]) setServiceStatus(id, "idle");

  // ---- periodic maintenance ----
  const HOUR = 3600_000;
  const maint = setInterval(() => {
    void enqueue("memory.forget", {}, { priority: PRIORITY.memory, dedupeKey: "memory.forget" });
    void enqueue("system.backup", {}, { priority: PRIORITY.system, dedupeKey: "system.backup" });
  }, 6 * HOUR);
  maint.unref?.();
  void enqueue("system.backup", {}, { priority: PRIORITY.system, dedupeKey: "system.backup", delayMs: 60_000 });

  // ---- graceful shutdown ----
  const shutdown = () => {
    log.info("shutting down");
    clearInterval(maint);
    stopScheduler();
    stopMonitoring();
    setServiceStatus("core", "stopped");
    void bus.emit("system.stopped", {});
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);

  setServiceStatus("core", "running");
  await bus.emit("system.started", {});
  log.info("core started");
}
