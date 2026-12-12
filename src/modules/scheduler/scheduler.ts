import os from "node:os";
import { and, asc, eq, inArray, lte, sql, lt } from "drizzle-orm";
import { db } from "@/db";
import { jobs } from "@/db/schema";
import { getSettings } from "@/core/config";
import { createLogger } from "@/core/logger";
import { countProcessed, listServices, setServiceStatus } from "@/core/services";

const log = createLogger("scheduler");

/** Lower number = higher priority (see spec §14). */
export const PRIORITY = {
  user: 1,
  system: 2,
  memory: 3,
  indexing: 4,
  experience: 5,
  dataset: 6,
  training: 7,
} as const;

export type JobResult = Record<string, unknown> | void;
export interface JobDef {
  service: string;
  handler: (payload: Record<string, unknown>, jobId: string) => Promise<JobResult>;
}

interface State {
  defs: Map<string, JobDef>;
  timer: NodeJS.Timeout | null;
  busy: boolean;
  activeUserTasks: number;
  pausedReason: string | null;
  ticks: number;
}

const g = globalThis as typeof globalThis & { __lacSched?: State };
const state: State = (g.__lacSched ??= {
  defs: new Map(),
  timer: null,
  busy: false,
  activeUserTasks: 0,
  pausedReason: null,
  ticks: 0,
});

/** User-facing work (chat generation) takes priority over background jobs. */
export const userActivity = {
  begin() {
    state.activeUserTasks++;
  },
  end() {
    state.activeUserTasks = Math.max(0, state.activeUserTasks - 1);
  },
  get active() {
    return state.activeUserTasks;
  },
};

export function registerJob(type: string, def: JobDef) {
  state.defs.set(type, def);
}

export async function enqueue(
  type: string,
  payload: Record<string, unknown> = {},
  opts: { priority?: number; dedupeKey?: string; delayMs?: number } = {},
) {
  const rows = await db
    .insert(jobs)
    .values({
      type,
      payload,
      priority: opts.priority ?? PRIORITY.system,
      dedupeKey: opts.dedupeKey,
      runAfter: new Date(Date.now() + (opts.delayMs ?? 0)),
    })
    .onConflictDoNothing({ target: jobs.dedupeKey })
    .returning({ id: jobs.id });
  return rows[0]?.id ?? null; // null => identical job is already pending (idempotent)
}

export async function startScheduler() {
  if (state.timer) return;
  setServiceStatus("scheduler", "starting");
  // Crash recovery: jobs left in "running" by a previous process go back to the queue.
  const recovered = await db
    .update(jobs)
    .set({ status: "queued", startedAt: null })
    .where(eq(jobs.status, "running"))
    .returning({ id: jobs.id });
  if (recovered.length) log.info(`recovered ${recovered.length} interrupted job(s)`);
  state.timer = setInterval(() => void tick(), 1500);
  state.timer.unref?.();
  setServiceStatus("scheduler", "idle");
}

export function stopScheduler() {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  setServiceStatus("scheduler", "stopped");
}

async function pauseReason(): Promise<string | null> {
  const s = await getSettings();
  if (s.runtime.pauseBackgroundDuringChat && state.activeUserTasks > 0) return "user request in progress";
  const freeMb = os.freemem() / 1024 / 1024;
  if (freeMb < s.runtime.minFreeRamMb) return `low memory (${Math.round(freeMb)} MB free)`;
  return null;
}

async function tick() {
  if (state.busy) return;
  state.busy = true;
  try {
    const reason = await pauseReason();
    state.pausedReason = reason;
    if (reason) {
      setServiceStatus("scheduler", "idle", `paused: ${reason}`);
      return;
    }
    const types = [...state.defs.keys()];
    if (!types.length) return;

    const claimed = await db.execute(sql`
      update jobs set status = 'running', started_at = now(), attempts = attempts + 1
      where id = (
        select id from jobs
        where status = 'queued' and run_after <= now() and type in (${sql.join(types.map((t) => sql`${t}`), sql`, `)})
        order by priority asc, created_at asc
        limit 1 for update skip locked
      )
      returning id, type, payload, attempts, max_attempts`);
    const job = claimed.rows[0] as { id: string; type: string; payload: Record<string, unknown>; attempts: number; max_attempts: number } | undefined;

    if (!job) {
      setServiceStatus("scheduler", "idle");
      if (++state.ticks % 200 === 0) await prune();
      return;
    }

    const def = state.defs.get(job.type)!;
    setServiceStatus("scheduler", "busy", job.type);
    setServiceStatus(def.service, "busy", job.type);
    try {
      const result = await def.handler(job.payload, job.id);
      await db
        .update(jobs)
        .set({ status: "done", result: result ?? {}, finishedAt: new Date(), dedupeKey: null, error: null })
        .where(eq(jobs.id, job.id));
      countProcessed(def.service);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      log.warn(`job ${job.type} failed`, e);
      const final = job.attempts >= job.max_attempts;
      await db
        .update(jobs)
        .set({
          status: final ? "failed" : "queued",
          error,
          finishedAt: final ? new Date() : null,
          dedupeKey: final ? null : undefined,
          runAfter: new Date(Date.now() + 5000 * job.attempts), // linear backoff
        })
        .where(eq(jobs.id, job.id));
      if (final) setServiceStatus(def.service, "error", error.slice(0, 120));
    } finally {
      // keep "error" visible until the next successful job
      const svc = listServices().find((x) => x.id === def.service);
      if (svc && svc.status !== "error") setServiceStatus(def.service, "idle");
      setServiceStatus("scheduler", "idle");
    }
  } catch (e) {
    log.error("tick failed", e);
    setServiceStatus("scheduler", "error", e instanceof Error ? e.message : "tick failed");
  } finally {
    state.busy = false;
  }
}

async function prune() {
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000);
  await db.delete(jobs).where(and(inArray(jobs.status, ["done", "cancelled"]), lt(jobs.finishedAt, cutoff)));
}

export async function queueSnapshot() {
  const rows = await db
    .select({ status: jobs.status, type: jobs.type, n: sql<number>`count(*)::int` })
    .from(jobs)
    .where(inArray(jobs.status, ["queued", "running", "failed"]))
    .groupBy(jobs.status, jobs.type);
  const recent = await db.select().from(jobs).orderBy(sql`coalesce(${jobs.finishedAt}, ${jobs.createdAt}) desc`).limit(15);
  const count = (s: string) => rows.filter((r) => r.status === s).reduce((a, r) => a + r.n, 0);
  return {
    queued: count("queued"),
    running: count("running"),
    failed: count("failed"),
    paused: state.pausedReason,
    activeUserTasks: state.activeUserTasks,
    recent: recent.map((j) => ({
      id: j.id,
      type: j.type,
      status: j.status,
      priority: j.priority,
      attempts: j.attempts,
      error: j.error,
      createdAt: j.createdAt,
      finishedAt: j.finishedAt,
    })),
  };
}

export async function retryFailed() {
  const r = await db
    .update(jobs)
    .set({ status: "queued", attempts: 0, error: null, runAfter: new Date() })
    .where(eq(jobs.status, "failed"))
    .returning({ id: jobs.id });
  return r.length;
}

export async function dueSoon() {
  return db.select().from(jobs).where(and(eq(jobs.status, "queued"), lte(jobs.runAfter, new Date()))).orderBy(asc(jobs.priority)).limit(5);
}
