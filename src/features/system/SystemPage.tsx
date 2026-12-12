"use client";

import { useState } from "react";
import { Download, HardDriveDownload, RotateCw } from "lucide-react";
import { api, fmtDuration, fmtTime, useApi } from "@/lib/api";
import { Badge, Button, Dot, Empty, ErrorNote, Meter, Page, PageBody, PageHeader, Section, Sparkline } from "@/components/ui";

interface Svc {
  id: string;
  name: string;
  status: "stopped" | "starting" | "running" | "idle" | "busy" | "error";
  detail?: string;
  processed: number;
}
interface Data {
  cpu: { usage: number; cores: number; model: string };
  ram: { usedMb: number; totalMb: number; processMb: number };
  gpu: { name: string; utilization: number; vramUsedMb: number; vramTotalMb: number } | null;
  host: { platform: string; arch: string; hostname: string; node: string };
  uptimeSec: number;
  history: { t: number; cpu: number; ramUsedMb: number; ramTotalMb: number; gpu: number | null }[];
  services: Svc[];
  queue: { queued: number; running: number; failed: number; paused: string | null; activeUserTasks: number; recent: { id: string; type: string; status: string; priority: number; attempts: number; error: string | null; finishedAt: string | null; createdAt: string }[] };
  metrics: { lastTokensPerSec: number | null; avgTokensPerSec: number | null; tokensLastHour: number; generations: number };
  errors: { at: string; source: string; message: string }[];
  db: { ok: boolean; latencyMs: number };
  model: { id: string; fellBack: boolean; provider: string };
  memory: { total: number; archived: number };
  learning: { feedback: { total: number }; datasets: number; evals: number };
  events: { lastMinute: number };
}

const tone = (s: Svc["status"]) => (s === "error" ? "err" : s === "busy" ? "warn" : s === "stopped" ? "muted" : s === "starting" ? "accent" : "ok") as "err" | "warn" | "muted" | "accent" | "ok";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted">{title}</div>
      {children}
    </div>
  );
}

export function SystemPage() {
  const { data, error, reload } = useApi<Data>("/api/monitoring", 3000);
  const { data: backup, reload: reloadBackup } = useApi<{ backups: string[]; integrity: { ok: boolean; orphanChunks: number; orphanMessages: number; unindexed: number } }>("/api/system/backup");
  const [msg, setMsg] = useState<string | null>(null);

  if (!data) return <Page><PageHeader title="System" /><PageBody><ErrorNote error={error ?? "Loading…"} /></PageBody></Page>;
  const { cpu, ram, gpu } = data;

  return (
    <Page>
      <PageHeader title="System" subtitle={`${data.host.hostname} · ${data.host.platform}/${data.host.arch} · Node ${data.host.node} · core uptime ${fmtDuration(data.uptimeSec)}`} />
      <PageBody>
        <ErrorNote error={error} />
        {msg && <div className="rounded-sm border border-line bg-surface px-3 py-2 text-xs text-muted">{msg}</div>}

        <div className="grid gap-4 md:grid-cols-4">
          <Card title="CPU">
            <Meter label={`${cpu.cores} cores`} value={cpu.usage} />
            <div className="mt-3"><Sparkline values={data.history.map((h) => h.cpu)} /></div>
          </Card>
          <Card title="RAM">
            <Meter label="System" value={ram.usedMb} max={ram.totalMb} detail={`${(ram.usedMb / 1024).toFixed(1)} / ${(ram.totalMb / 1024).toFixed(1)} GB`} />
            <div className="mt-3"><Sparkline values={data.history.map((h) => (h.ramUsedMb / h.ramTotalMb) * 100)} /></div>
            <div className="mt-1 text-[11px] text-muted">Core process: {ram.processMb} MB</div>
          </Card>
          <Card title="GPU">
            {gpu ? (
              <>
                <Meter label={gpu.name} value={gpu.utilization} />
                <div className="mt-3"><Sparkline values={data.history.map((h) => h.gpu)} /></div>
              </>
            ) : <div className="text-xs text-muted">No NVIDIA GPU detected (nvidia-smi unavailable). CPU inference is used.</div>}
          </Card>
          <Card title="VRAM">
            {gpu ? <Meter label="Video memory" value={gpu.vramUsedMb} max={gpu.vramTotalMb} detail={`${(gpu.vramUsedMb / 1024).toFixed(1)} / ${(gpu.vramTotalMb / 1024).toFixed(1)} GB`} /> : <div className="text-xs text-muted">—</div>}
          </Card>
        </div>

        <div className="grid gap-4 md:grid-cols-4">
          <Card title="Active model"><div className="truncate text-[13px]">{data.model.id}</div>{data.model.fellBack && <div className="mt-1 text-[11px] text-warn">bound provider offline → built-in fallback</div>}</Card>
          <Card title="Generation"><div className="text-[13px]">{data.metrics.lastTokensPerSec ?? "—"} tok/s <span className="text-muted">(avg {data.metrics.avgTokensPerSec ?? "—"})</span></div><div className="mt-1 text-[11px] text-muted">{data.metrics.tokensLastHour} tokens last hour</div></Card>
          <Card title="Database"><div className="flex items-center gap-2 text-[13px]"><Dot tone={data.db.ok ? "ok" : "err"} /> {data.db.ok ? "connected" : "error"}<span className="text-muted">{data.db.latencyMs} ms</span></div></Card>
          <Card title="Subsystems"><div className="space-y-0.5 text-[12px]"><div>Memory: {data.memory.total} active</div><div>Learning: {data.learning.feedback.total} ratings, {data.learning.datasets} datasets</div><div className="text-muted">{data.events.lastMinute} events/min</div></div></Card>
        </div>

        <Section title="Services">
          <table className="w-full text-[13px]">
            <tbody className="divide-y divide-line">
              {data.services.map((s) => (
                <tr key={s.id}>
                  <td className="px-4 py-2">{s.name}</td>
                  <td><span className="inline-flex items-center gap-1.5 text-xs"><Dot tone={tone(s.status)} />{s.status}</span></td>
                  <td className="max-w-64 truncate text-xs text-muted">{s.detail}</td>
                  <td className="px-4 text-right text-xs text-muted">{s.processed ? `${s.processed} jobs` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section
          title="Background queue"
          hint={data.queue.paused ? `Paused: ${data.queue.paused}` : "Priority: user request › system › memory › indexing › experience › datasets › training"}
          actions={data.queue.failed > 0 && <Button size="sm" onClick={async () => { await api("/api/monitoring", { method: "POST", body: { action: "retry-failed" } }); await reload(); }}><RotateCw size={12} /> Retry {data.queue.failed} failed</Button>}
        >
          <div className="grid grid-cols-3 divide-x divide-line border-b border-line text-center text-xs">
            <div className="py-2"><div className="text-lg font-semibold tabular-nums">{data.queue.queued}</div>queued</div>
            <div className="py-2"><div className="text-lg font-semibold tabular-nums">{data.queue.running}</div>running</div>
            <div className="py-2"><div className="text-lg font-semibold tabular-nums">{data.queue.failed}</div>failed</div>
          </div>
          {data.queue.recent.length === 0 ? <Empty>No jobs yet.</Empty> : (
            <ul className="divide-y divide-line text-xs">
              {data.queue.recent.map((j) => (
                <li key={j.id} className="flex items-center justify-between px-4 py-1.5">
                  <span><span className="font-mono">{j.type}</span> <span className="text-muted">p{j.priority}{j.attempts > 1 ? ` · attempt ${j.attempts}` : ""}{j.error ? ` · ${j.error}` : ""}</span></span>
                  <span className="flex items-center gap-3"><Badge tone={j.status === "done" ? "ok" : j.status === "failed" ? "err" : j.status === "running" ? "warn" : "muted"}>{j.status}</Badge><span className="w-28 text-right text-muted">{fmtTime(j.finishedAt ?? j.createdAt)}</span></span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Recent errors">
          {data.errors.length === 0 ? <Empty>No errors.</Empty> : (
            <ul className="divide-y divide-line text-xs">
              {data.errors.map((e, i) => <li key={i} className="px-4 py-1.5"><span className="font-mono text-err">{e.source}</span> <span className="text-muted">{e.message} · {fmtTime(e.at)}</span></li>)}
            </ul>
          )}
        </Section>

        <Section
          title="Backup & integrity"
          hint="Automatic backup every 6 hours (last 7 kept) into data/backups."
          actions={
            <div className="flex gap-2">
              <Button size="sm" onClick={async () => { const r = await api<{ file: string }>("/api/system/backup", { method: "POST" }); setMsg(`Backup written: ${r.file}`); await reloadBackup(); }}><HardDriveDownload size={12} /> Backup now</Button>
              <a className="inline-flex items-center gap-1.5 rounded-sm border border-line bg-surface-2 px-2 py-1 text-xs hover:border-muted/50" href="/api/system/backup?download=1"><Download size={12} /> Download JSON</a>
            </div>
          }
        >
          <div className="space-y-1 p-4 text-[13px]">
            <div className="flex items-center gap-2"><Dot tone={backup?.integrity.ok === false ? "err" : "ok"} /> Integrity: {backup ? (backup.integrity.ok ? "no problems found" : `orphans: ${backup.integrity.orphanChunks} chunks, ${backup.integrity.orphanMessages} messages; ${backup.integrity.unindexed} empty indexes`) : "…"}</div>
            <div className="text-xs text-muted">Stored backups: {backup?.backups.length ? backup.backups.slice(0, 3).join(", ") : "none yet"}</div>
          </div>
        </Section>
      </PageBody>
    </Page>
  );
}
