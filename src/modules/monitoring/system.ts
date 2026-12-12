import os from "node:os";
import { execFile } from "node:child_process";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { events, jobs, messages } from "@/db/schema";
import { listServices, setServiceStatus } from "@/core/services";

export interface GpuInfo {
  name: string;
  utilization: number;
  vramUsedMb: number;
  vramTotalMb: number;
}

export interface Sample {
  t: number;
  cpu: number;
  ramUsedMb: number;
  ramTotalMb: number;
  gpu: number | null;
  vramUsedMb: number | null;
}

const g = globalThis as typeof globalThis & {
  __lacMon?: { prev: ReturnType<typeof cpuTimes>; history: Sample[]; timer: NodeJS.Timeout | null; gpu: { at: number; v: GpuInfo | null }; startedAt: number };
};

function cpuTimes() {
  return os.cpus().reduce(
    (a, c) => {
      const t = c.times;
      a.idle += t.idle;
      a.total += t.user + t.nice + t.sys + t.idle + t.irq;
      return a;
    },
    { idle: 0, total: 0 },
  );
}

const mon = (g.__lacMon ??= { prev: cpuTimes(), history: [], timer: null, gpu: { at: 0, v: null }, startedAt: Date.now() });

function cpuUsage(): number {
  const cur = cpuTimes();
  const dTotal = cur.total - mon.prev.total;
  const dIdle = cur.idle - mon.prev.idle;
  mon.prev = cur;
  return dTotal > 0 ? Math.round((1 - dIdle / dTotal) * 1000) / 10 : 0;
}

async function readGpu(): Promise<GpuInfo | null> {
  if (Date.now() - mon.gpu.at < 4000) return mon.gpu.v;
  const v = await new Promise<GpuInfo | null>((resolve) => {
    execFile(
      "nvidia-smi",
      ["--query-gpu=name,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"],
      { timeout: 1500, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) return resolve(null);
        const [name, util, used, total] = stdout.trim().split("\n")[0].split(",").map((s) => s.trim());
        resolve({ name, utilization: Number(util), vramUsedMb: Number(used), vramTotalMb: Number(total) });
      },
    );
  });
  mon.gpu = { at: Date.now(), v };
  return v;
}

async function takeSample() {
  const gpu = await readGpu();
  const total = os.totalmem() / 1048576;
  const s: Sample = {
    t: Date.now(),
    cpu: cpuUsage(),
    ramUsedMb: Math.round(total - os.freemem() / 1048576),
    ramTotalMb: Math.round(total),
    gpu: gpu?.utilization ?? null,
    vramUsedMb: gpu?.vramUsedMb ?? null,
  };
  mon.history.push(s);
  if (mon.history.length > 120) mon.history.shift();
  return s;
}

export function startMonitoring() {
  if (mon.timer) return;
  setServiceStatus("monitoring-worker", "running");
  mon.timer = setInterval(() => void takeSample().catch(() => undefined), 5000);
  mon.timer.unref?.();
  void takeSample();
}

export function stopMonitoring() {
  if (mon.timer) clearInterval(mon.timer);
  mon.timer = null;
  setServiceStatus("monitoring-worker", "stopped");
}

export async function dbHealth() {
  const t = Date.now();
  try {
    await db.execute(sql`select 1`);
    return { ok: true, latencyMs: Date.now() - t };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - t, error: e instanceof Error ? e.message : "error" };
  }
}

export async function generationMetrics() {
  const rows = await db
    .select({ meta: messages.meta, createdAt: messages.createdAt })
    .from(messages)
    .where(eq(messages.role, "assistant"))
    .orderBy(desc(messages.createdAt))
    .limit(60);
  const real = rows.filter((r) => r.meta.provider && r.meta.provider !== "builtin" && r.meta.tokensPerSec);
  const hourAgo = Date.now() - 3600_000;
  return {
    lastTokensPerSec: real[0]?.meta.tokensPerSec ?? null,
    avgTokensPerSec: real.length ? Math.round((real.reduce((s, r) => s + (r.meta.tokensPerSec ?? 0), 0) / real.length) * 10) / 10 : null,
    tokensLastHour: rows.filter((r) => r.createdAt.getTime() > hourAgo).reduce((s, r) => s + (r.meta.tokens ?? 0), 0),
    generations: rows.length,
  };
}

export async function recentErrors() {
  const ev = await db.select().from(events).where(eq(events.status, "failed")).orderBy(desc(events.createdAt)).limit(5);
  const jb = await db.select().from(jobs).where(eq(jobs.status, "failed")).orderBy(desc(jobs.finishedAt)).limit(5);
  return [
    ...ev.map((e) => ({ at: e.createdAt, source: `event:${e.type}`, message: e.error ?? "failed" })),
    ...jb.map((j) => ({ at: j.finishedAt ?? j.createdAt, source: `job:${j.type}`, message: j.error ?? "failed" })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 8);
}

export async function resourceSnapshot() {
  const total = os.totalmem() / 1048576;
  const free = os.freemem() / 1048576;
  const gpu = await readGpu();
  return {
    cpu: { usage: mon.history.at(-1)?.cpu ?? 0, cores: os.cpus().length, model: os.cpus()[0]?.model ?? "unknown" },
    ram: { usedMb: Math.round(total - free), totalMb: Math.round(total), processMb: Math.round(process.memoryUsage().rss / 1048576) },
    gpu,
    host: { platform: os.platform(), arch: os.arch(), hostname: os.hostname(), node: process.version },
    uptimeSec: Math.round((Date.now() - mon.startedAt) / 1000),
    history: mon.history,
    services: listServices(),
  };
}
