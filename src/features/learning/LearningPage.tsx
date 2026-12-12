"use client";

import { useState } from "react";
import { Download, FlaskConical, RotateCcw, ThumbsDown, ThumbsUp } from "lucide-react";
import { api, fmtTime, useApi } from "@/lib/api";
import { Badge, Button, Empty, ErrorNote, Field, Page, PageBody, PageHeader, Section, inputCls } from "@/components/ui";

interface Status {
  feedback: { total: number; pos: number; neg: number; corr: number };
  insights: {
    at: string;
    byModel: { model: string; positive: number; negative: number }[];
    weakTopics: { term: string; count: number }[];
    preferred: { avgLength: number; codeShare: number };
  } | null;
  datasets: { id: string; version: number; name: string; stats: Record<string, number>; createdAt: string }[];
  evals: { id: string; modelId: string; score: number; latencyMs: number; tokensPerSec: number; verdict: string; createdAt: string; details: { id: string; ok: boolean }[] }[];
  training: { id: string; baseModel: string; method: string; status: string; note: string | null; createdAt: string }[];
  recentFeedback: { id: string; rating: number; correction: string | null; snippet: string; createdAt: string }[];
  workingModel: string;
  canRollback: boolean;
}
interface Models {
  models: { id: string; kind: string }[];
}

const verdictTone = { better: "ok", worse: "err", promoted: "accent", none: "muted" } as const;

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="px-4 py-3">
      <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}

export function LearningPage() {
  const { data, error, reload } = useApi<Status>("/api/learning/status", 6000);
  const { data: models } = useApi<Models>("/api/models");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [evalModel, setEvalModel] = useState("");
  const [train, setTrain] = useState({ datasetId: "", baseModel: "", method: "qlora" });
  const [info, setInfo] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setErr(null);
    setInfo(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  };

  if (!data) return <Page><PageHeader title="Learning" /><PageBody><ErrorNote error={error} /></PageBody></Page>;
  const chatModels = (models?.models ?? []).filter((m) => m.kind === "chat");
  const target = evalModel || data.workingModel;

  return (
    <Page>
      <PageHeader title="Learning" subtitle="Experience is collected from explicit ratings and corrections. Nothing is trained or replaced automatically." />
      <PageBody>
        <ErrorNote error={err ?? error} />
        {info && <div className="rounded-sm border border-ok/30 bg-ok/10 px-3 py-2 text-xs text-ok">{info}</div>}

        <div className="grid grid-cols-2 divide-x divide-line rounded-md border border-line bg-surface md:grid-cols-4">
          <Stat label="Rated answers" value={data.feedback.total} />
          <Stat label="Good" value={data.feedback.pos} />
          <Stat label="Bad" value={data.feedback.neg} />
          <Stat label="Corrections" value={data.feedback.corr} />
        </div>

        <Section title="Experience analysis" hint="Updated by the Learning Worker after new feedback.">
          {!data.insights ? (
            <Empty>No feedback yet. Use <ThumbsUp size={12} className="inline" /> / <ThumbsDown size={12} className="inline" /> under assistant answers in Chat.</Empty>
          ) : (
            <div className="grid gap-5 p-4 text-[13px] md:grid-cols-3">
              <div>
                <div className="mb-1.5 text-xs text-muted">By model</div>
                {data.insights.byModel.map((m) => (
                  <div key={m.model} className="flex justify-between"><span className="truncate">{m.model}</span><span className="text-muted">+{m.positive} / −{m.negative}</span></div>
                ))}
              </div>
              <div>
                <div className="mb-1.5 text-xs text-muted">Recurring weak topics</div>
                {data.insights.weakTopics.length ? data.insights.weakTopics.map((t) => <Badge key={t.term}>{t.term} ×{t.count}</Badge>) : <span className="text-muted">none detected</span>}
              </div>
              <div>
                <div className="mb-1.5 text-xs text-muted">Preferred answer style</div>
                <div>avg length {data.insights.preferred.avgLength} chars</div>
                <div>code in {data.insights.preferred.codeShare}% of good answers</div>
              </div>
            </div>
          )}
        </Section>

        <Section
          title="Datasets"
          hint="Versioned. Built only from 👍 answers of real models and explicit corrections — never whole conversations."
          actions={<Button size="sm" variant="primary" disabled={busy === "ds"} onClick={() => run("ds", async () => { await api("/api/learning/datasets", { method: "POST", body: {} }); setInfo("Dataset created."); })}>Build new version</Button>}
        >
          {data.datasets.length === 0 ? (
            <Empty>No datasets yet.</Empty>
          ) : (
            <ul className="divide-y divide-line text-[13px]">
              {data.datasets.map((d) => (
                <li key={d.id} className="flex items-center justify-between px-4 py-2.5">
                  <div>
                    <span className="font-medium">v{d.version}</span> <span className="text-muted">{d.name} · {fmtTime(d.createdAt)}</span>
                    <div className="text-[11px] text-muted">{d.stats.train} train · {d.stats.validation} validation · {d.stats.corrections} corrections · {d.stats.rejected} rejected by quality filter</div>
                  </div>
                  <div className="flex gap-1">
                    <a className="inline-flex items-center gap-1 rounded-sm border border-line bg-surface-2 px-2 py-1 text-xs hover:border-muted/50" href={`/api/learning/datasets/${d.id}?split=train`}><Download size={11} /> train.jsonl</a>
                    <a className="inline-flex items-center gap-1 rounded-sm border border-line bg-surface-2 px-2 py-1 text-xs hover:border-muted/50" href={`/api/learning/datasets/${d.id}?split=validation`}><Download size={11} /> val.jsonl</a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section
          title="Evaluation"
          hint="A fixed regression suite. A candidate model is promoted only if it does not score below the working model."
          actions={data.canRollback && <Button size="sm" onClick={() => run("rb", async () => { await api("/api/learning/promote", { method: "POST", body: { rollback: true } }); setInfo("Rolled back to the previous model configuration."); })}><RotateCcw size={12} /> Roll back model</Button>}
        >
          <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
            <div className="min-w-60 flex-1">
              <Field label={`Model to test (working model: ${data.workingModel})`}>
                <select className={inputCls} value={target} onChange={(e) => setEvalModel(e.target.value)}>
                  {chatModels.map((m) => <option key={m.id} value={m.id}>{m.id}</option>)}
                </select>
              </Field>
            </div>
            <Button disabled={busy === "eval"} onClick={() => run("eval", async () => { await api("/api/learning/evaluate", { method: "POST", body: { modelId: target } }); })}>
              <FlaskConical size={13} /> {busy === "eval" ? "Running…" : "Run evaluation"}
            </Button>
          </div>
          {data.evals.length === 0 ? (
            <Empty>No evaluations yet.</Empty>
          ) : (
            <table className="w-full text-[13px]">
              <thead className="text-left text-[11px] uppercase tracking-wider text-muted">
                <tr><th className="px-4 py-2 font-medium">Model</th><th className="font-medium">Score</th><th className="font-medium">Latency</th><th className="font-medium">Speed</th><th className="font-medium">vs working</th><th /></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.evals.map((e) => (
                  <tr key={e.id}>
                    <td className="px-4 py-2"><div>{e.modelId}</div><div className="text-[11px] text-muted">{fmtTime(e.createdAt)}</div></td>
                    <td className="tabular-nums">{Math.round(e.score * 100)}% <span className="text-[11px] text-muted">({e.details.filter((d) => d.ok).length}/{e.details.length})</span></td>
                    <td className="tabular-nums text-muted">{e.latencyMs} ms</td>
                    <td className="tabular-nums text-muted">{e.tokensPerSec} tok/s</td>
                    <td><Badge tone={verdictTone[e.verdict as keyof typeof verdictTone] ?? "muted"}>{e.verdict === "none" ? "baseline" : e.verdict}</Badge></td>
                    <td className="px-4 text-right">
                      {e.modelId !== data.workingModel && e.verdict !== "promoted" && (
                        <Button size="sm" disabled={e.verdict === "worse" || busy === e.id} onClick={() => run(e.id, async () => { await api("/api/learning/promote", { method: "POST", body: { runId: e.id } }); setInfo(`${e.modelId} is now the working chat model.`); })}>Promote</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        <Section title="Fine-tuning preparation" hint="Exports versioned JSONL + a trainer config and checks resources. Training is run manually with an external trainer (optional on weak hardware).">
          <div className="grid gap-3 p-4 md:grid-cols-4">
            <Field label="Dataset">
              <select className={inputCls} value={train.datasetId} onChange={(e) => setTrain({ ...train, datasetId: e.target.value })}>
                <option value="">Select…</option>
                {data.datasets.map((d) => <option key={d.id} value={d.id}>v{d.version}</option>)}
              </select>
            </Field>
            <Field label="Base model"><input className={inputCls} placeholder="Qwen2.5-3B-Instruct" value={train.baseModel} onChange={(e) => setTrain({ ...train, baseModel: e.target.value })} /></Field>
            <Field label="Method">
              <select className={inputCls} value={train.method} onChange={(e) => setTrain({ ...train, method: e.target.value })}>
                <option value="qlora">QLoRA (4-bit)</option><option value="lora">LoRA</option><option value="full">Full</option>
              </select>
            </Field>
            <div className="flex items-end"><Button disabled={!train.datasetId || !train.baseModel.trim()} onClick={() => run("train", async () => { const r = await api<{ dir: string; warnings: string[] }>("/api/learning/training", { method: "POST", body: train }); setInfo(`Prepared in ${r.dir}. ${r.warnings.join(" ")}`); })}>Prepare</Button></div>
          </div>
          {data.training.length > 0 && (
            <ul className="divide-y divide-line border-t border-line text-xs">
              {data.training.map((t) => (
                <li key={t.id} className="px-4 py-2"><span className="text-[13px]">{t.baseModel}</span> <Badge>{t.method}</Badge> <Badge tone="warn">{t.status}</Badge> <span className="text-muted">{fmtTime(t.createdAt)}</span><div className="mt-0.5 text-muted">{t.note}</div></li>
              ))}
            </ul>
          )}
        </Section>

        {data.recentFeedback.length > 0 && (
          <Section title="Recent feedback">
            <ul className="divide-y divide-line text-[13px]">
              {data.recentFeedback.map((f) => (
                <li key={f.id} className="flex gap-3 px-4 py-2">
                  {f.rating > 0 ? <ThumbsUp size={13} className="mt-0.5 shrink-0 text-ok" /> : <ThumbsDown size={13} className="mt-0.5 shrink-0 text-err" />}
                  <div className="min-w-0"><div className="truncate text-muted">{f.snippet}</div>{f.correction && <div className="truncate text-xs">Correction: {f.correction}</div>}</div>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </PageBody>
    </Page>
  );
}
