"use client";

import { useState } from "react";
import { Download, RotateCcw, Trash2, Upload } from "lucide-react";
import { api, fmtBytes, useApi } from "@/lib/api";
import { Badge, Button, Dot, Empty, ErrorNote, Field, Page, PageBody, PageHeader, Section, inputCls } from "@/components/ui";

interface Model {
  id: string;
  provider: string;
  name: string;
  kind: "chat" | "embedding";
  contextWindow: number;
  sizeBytes?: number;
  family?: string;
  loaded: boolean;
  custom?: boolean;
}
interface Data {
  models: Model[];
  providers: { id: string; label: string; online: boolean; detail: string; url?: string }[];
  bindings: Record<string, string>;
  tasks: { id: string; label: string; hint: string }[];
  generation: { temperature: number; maxTokens: number; contextWindow: number };
  canRollback: boolean;
}

export function ModelsPage() {
  const { data, error, reload } = useApi<Data>("/api/models", 8000);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [custom, setCustom] = useState({ provider: "ollama", name: "", kind: "chat" });
  const [gen, setGen] = useState<Data["generation"] | null>(null);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setErr(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  };

  if (!data) return <Page><PageHeader title="Models" /><PageBody><ErrorNote error={error} /></PageBody></Page>;
  const bindings = { ...data.bindings, ...draft };
  const dirty = Object.keys(draft).length > 0;
  const g = gen ?? data.generation;
  const optionsFor = (task: string) => data.models.filter((m) => (task === "embeddings" ? m.kind === "embedding" : m.kind === "chat"));

  return (
    <Page>
      <PageHeader title="Models" subtitle="Any model can be swapped without touching memory, knowledge or history." />
      <PageBody>
        <ErrorNote error={err} />

        <Section title="Providers" hint="Runtime adapters. Unreachable providers are skipped; the built-in responder is the safe fallback.">
          <div className="divide-y divide-line">
            {data.providers.map((p) => (
              <div key={p.id} className="flex items-center justify-between px-4 py-2.5 text-[13px]">
                <div className="flex items-center gap-2.5">
                  <Dot tone={p.online ? "ok" : "muted"} />
                  <span>{p.label}</span>
                  {p.url && <span className="font-mono text-[11px] text-muted">{p.url}</span>}
                </div>
                <span className="text-xs text-muted">{p.online ? p.detail : p.detail}</span>
              </div>
            ))}
          </div>
        </Section>

        <Section
          title="Task assignment"
          hint="Which model serves which task. Stored in settings, never hard-coded."
          actions={
            <div className="flex gap-2">
              {data.canRollback && (
                <Button size="sm" disabled={busy === "rb"} onClick={() => run("rb", () => api("/api/models/bindings", { method: "POST", body: { rollback: true } }))}>
                  <RotateCcw size={12} /> Roll back
                </Button>
              )}
              <Button size="sm" variant="primary" disabled={!dirty || busy === "bind"} onClick={() => run("bind", async () => { await api("/api/models/bindings", { method: "POST", body: { bindings: draft } }); setDraft({}); })}>
                Save
              </Button>
            </div>
          }
        >
          <div className="grid gap-4 p-4 md:grid-cols-2">
            {data.tasks.map((t) => (
              <Field key={t.id} label={t.label} hint={t.hint}>
                <select className={inputCls} value={bindings[t.id]} onChange={(e) => setDraft((d) => ({ ...d, [t.id]: e.target.value }))}>
                  {!optionsFor(t.id).some((m) => m.id === bindings[t.id]) && <option value={bindings[t.id]}>{bindings[t.id]} (unavailable)</option>}
                  {optionsFor(t.id).map((m) => (
                    <option key={m.id} value={m.id}>{m.provider} · {m.name}</option>
                  ))}
                </select>
              </Field>
            ))}
          </div>
        </Section>

        <Section title="Available models">
          {data.models.length === 0 ? (
            <Empty>No models found.</Empty>
          ) : (
            <table className="w-full text-[13px]">
              <thead className="text-left text-[11px] uppercase tracking-wider text-muted">
                <tr><th className="px-4 py-2 font-medium">Model</th><th className="font-medium">Provider</th><th className="font-medium">Type</th><th className="font-medium">Size</th><th className="font-medium">State</th><th /></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.models.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2">{m.name}{m.family && <span className="ml-2 text-[11px] text-muted">{m.family}</span>}</td>
                    <td className="text-muted">{m.provider}</td>
                    <td className="text-muted">{m.kind}</td>
                    <td className="text-muted">{fmtBytes(m.sizeBytes)}</td>
                    <td>{m.loaded ? <Badge tone="ok">loaded</Badge> : <Badge>idle</Badge>}</td>
                    <td className="space-x-1 px-4 text-right">
                      {m.provider !== "builtin" && (m.loaded ? (
                        <Button size="sm" disabled={busy === m.id} onClick={() => run(m.id, () => api("/api/models/unload", { method: "POST", body: { id: m.id } }))}><Upload size={11} /> Unload</Button>
                      ) : (
                        <Button size="sm" disabled={busy === m.id} onClick={() => run(m.id, () => api("/api/models/load", { method: "POST", body: { id: m.id } }))}><Download size={11} /> {busy === m.id ? "Loading…" : "Load"}</Button>
                      ))}
                      {m.custom && <Button size="sm" variant="danger" onClick={() => run("rm" + m.id, () => api("/api/models", { method: "DELETE", body: { id: m.id } }))}><Trash2 size={11} /></Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        <div className="grid gap-6 md:grid-cols-2">
          <Section title="Register a model" hint="Add a model name that the provider can serve (e.g. a LoRA-merged tag).">
            <div className="space-y-3 p-4">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Provider">
                  <select className={inputCls} value={custom.provider} onChange={(e) => setCustom({ ...custom, provider: e.target.value })}>
                    {data.providers.filter((p) => p.id !== "builtin").map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                </Field>
                <Field label="Type">
                  <select className={inputCls} value={custom.kind} onChange={(e) => setCustom({ ...custom, kind: e.target.value })}>
                    <option value="chat">chat</option><option value="embedding">embedding</option>
                  </select>
                </Field>
              </div>
              <Field label="Model name" hint="Ollama: run `ollama pull llama3.2:3b` first, then it appears automatically.">
                <input className={inputCls} value={custom.name} placeholder="llama3.2:3b" onChange={(e) => setCustom({ ...custom, name: e.target.value })} />
              </Field>
              <Button disabled={!custom.name.trim()} onClick={() => run("add", async () => { await api("/api/models", { method: "POST", body: custom }); setCustom({ ...custom, name: "" }); })}>Add</Button>
            </div>
          </Section>

          <Section title="Generation parameters">
            <div className="space-y-3 p-4">
              <Field label={`Temperature: ${g.temperature}`}>
                <input type="range" min={0} max={1.5} step={0.05} className="w-full accent-[#5b8def]" value={g.temperature} onChange={(e) => setGen({ ...g, temperature: Number(e.target.value) })} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Max new tokens"><input type="number" className={inputCls} value={g.maxTokens} onChange={(e) => setGen({ ...g, maxTokens: Number(e.target.value) })} /></Field>
                <Field label="Context window"><input type="number" className={inputCls} value={g.contextWindow} onChange={(e) => setGen({ ...g, contextWindow: Number(e.target.value) })} /></Field>
              </div>
              <Button disabled={!gen} onClick={() => run("gen", async () => { await api("/api/settings", { method: "PUT", body: { generation: gen } }); setGen(null); })}>Save parameters</Button>
              <p className="text-[11px] text-muted">On 8 GB RAM prefer ≤ 4096 context and 3B-class 4-bit models.</p>
            </div>
          </Section>
        </div>
      </PageBody>
    </Page>
  );
}
