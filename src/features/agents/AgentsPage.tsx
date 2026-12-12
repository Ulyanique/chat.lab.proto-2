"use client";

import { useState } from "react";
import { Play, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { api, fmtTime, useApi } from "@/lib/api";
import { Badge, Button, Empty, ErrorNote, Field, Page, PageBody, PageHeader, Section, Toggle, cx, inputCls } from "@/components/ui";

interface Agent {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  tools: string[];
  modelTask: string;
  maxSteps: number;
  builtin: boolean;
  enabled: boolean;
  status: "idle" | "busy" | "disabled";
}
interface Tool {
  id: string;
  name: string;
  description: string;
  permissions: string[];
  dangerous?: boolean;
}
interface Step {
  kind: string;
  name: string;
  input?: unknown;
  output?: unknown;
  ok: boolean;
  ms: number;
}
interface Run {
  id: string;
  agentId: string;
  task: string;
  status: string;
  steps: Step[];
  result: string | null;
  error: string | null;
  modelId: string | null;
  createdAt: string;
}
interface Data {
  agents: Agent[];
  tools: Tool[];
  runs: Run[];
}
interface Audit {
  id: string;
  actor: string;
  action: string;
  target: string | null;
  ok: boolean;
  createdAt: string;
  detail: { error?: string | null };
}

const blank = { name: "", description: "", systemPrompt: "", tools: [] as string[], modelTask: "chat", maxSteps: 4 };
const preview = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v)).slice(0, 220);

function StepList({ steps }: { steps: Step[] }) {
  return (
    <ol className="space-y-1.5 text-xs">
      {steps.map((s, i) => (
        <li key={i} className="rounded-sm border border-line bg-bg px-2.5 py-1.5">
          <div className="flex items-center justify-between">
            <span><Badge tone={s.ok ? "ok" : "err"}>{s.kind}</Badge> <span className="font-mono">{s.name}</span></span>
            <span className="text-muted">{s.ms} ms</span>
          </div>
          {s.input !== undefined && Object.keys(s.input as object).length > 0 && <div className="mt-1 break-all font-mono text-muted">in: {preview(s.input)}</div>}
          {s.output !== undefined && <div className="mt-0.5 break-all font-mono text-muted">out: {preview(s.output)}</div>}
        </li>
      ))}
    </ol>
  );
}

export function AgentsPage() {
  const { data, error, reload } = useApi<Data>("/api/agents", 4000);
  const { data: audit } = useApi<{ audit: Audit[]; workspace: string }>("/api/tools", 8000);
  const [selected, setSelected] = useState<string>("research");
  const [task, setTask] = useState("");
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<Run | null>(null);
  const [form, setForm] = useState<(typeof blank & { id?: string }) | null>(null);

  const agent = data?.agents.find((a) => a.id === selected) ?? data?.agents[0];

  const execute = async () => {
    if (!agent || !task.trim()) return;
    setRunning(true);
    setErr(null);
    setResult(null);
    try {
      const r = await api<{ runId: string; output: string; steps: Step[]; model: string }>(`/api/agents/${agent.id}/execute`, { method: "POST", body: { input: task } });
      setResult({ id: r.runId, agentId: agent.id, task, status: "completed", steps: r.steps, result: r.output, error: null, modelId: r.model, createdAt: new Date().toISOString() });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Execution failed");
    } finally {
      setRunning(false);
      await reload();
    }
  };

  const act = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  };

  return (
    <Page>
      <PageHeader
        title="Agents"
        subtitle="Each agent has its own instructions, tool permissions, model task and step limit. Tools are sandboxed and audited."
        actions={<Button size="sm" onClick={() => setForm({ ...blank })}><Plus size={12} /> New agent</Button>}
      />
      <PageBody>
        <ErrorNote error={err ?? error} />

        {form && (
          <Section title={form.id ? "Edit agent" : "New agent"}>
            <div className="space-y-3 p-4">
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Name"><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
                <Field label="Description"><input className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
              </div>
              <Field label="System instructions"><textarea className={cx(inputCls, "min-h-20")} value={form.systemPrompt} onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })} /></Field>
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Model task">
                  <select className={inputCls} value={form.modelTask} onChange={(e) => setForm({ ...form, modelTask: e.target.value })}>
                    {["chat", "fast", "docs", "code", "extraction", "rewrite"].map((t) => <option key={t}>{t}</option>)}
                  </select>
                </Field>
                <Field label="Max tool steps"><input type="number" min={1} max={8} className={inputCls} value={form.maxSteps} onChange={(e) => setForm({ ...form, maxSteps: Number(e.target.value) })} /></Field>
              </div>
              <div>
                <div className="mb-1.5 text-xs text-muted">Allowed tools (everything else is denied)</div>
                <div className="grid gap-2 md:grid-cols-2">
                  {data?.tools.map((t) => (
                    <Toggle key={t.id} label={`${t.name}${t.dangerous ? " ⚠" : ""}`} hint={t.permissions.join(", ") || "no special permissions"} checked={form.tools.includes(t.id)} onChange={(v) => setForm({ ...form, tools: v ? [...form.tools, t.id] : form.tools.filter((x) => x !== t.id) })} />
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <Button variant="primary" disabled={!form.name.trim()} onClick={() => act(async () => { await api(form.id ? `/api/agents/${form.id}` : "/api/agents", { method: form.id ? "PATCH" : "POST", body: form }); setForm(null); })}>Save</Button>
                <Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
              </div>
            </div>
          </Section>
        )}

        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <Section title="Registry">
            <ul className="divide-y divide-line">
              {data?.agents.map((a) => (
                <li key={a.id} className={cx("cursor-pointer px-4 py-2.5", agent?.id === a.id && "bg-surface-2")} onClick={() => setSelected(a.id)}>
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium">{a.name}</span>
                    <span className="flex gap-1.5">
                      {a.builtin && <Badge>built-in</Badge>}
                      <Badge tone={a.status === "busy" ? "warn" : a.status === "disabled" ? "muted" : "ok"}>{a.status}</Badge>
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted">{a.description}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1">{a.tools.map((t) => <Badge key={t}>{t}</Badge>)}</div>
                </li>
              ))}
            </ul>
          </Section>

          <div className="space-y-6">
            {agent && (
              <Section
                title={`Run: ${agent.name}`}
                actions={
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setForm({ id: agent.id, name: agent.name, description: agent.description, systemPrompt: agent.systemPrompt, tools: agent.tools, modelTask: agent.modelTask, maxSteps: agent.maxSteps })}>Edit</Button>
                    <Button size="sm" variant="ghost" onClick={() => act(() => api(`/api/agents/${agent.id}`, { method: "PATCH", body: { ...agent, enabled: !agent.enabled } }))}>{agent.enabled ? "Disable" : "Enable"}</Button>
                    {!agent.builtin && <Button size="sm" variant="ghost" onClick={() => confirm("Delete agent?") && act(() => api(`/api/agents/${agent.id}`, { method: "DELETE" }))}><Trash2 size={12} className="text-err" /></Button>}
                  </div>
                }
              >
                <div className="space-y-3 p-4">
                  <textarea className={cx(inputCls, "min-h-20")} placeholder="Describe the task… e.g. “Find what my documents say about backups” or “calculate (12+3)*4”" value={task} onChange={(e) => setTask(e.target.value)} />
                  <Button variant="primary" disabled={running || !task.trim() || !agent.enabled} onClick={() => void execute()}><Play size={12} /> {running ? "Running…" : "Execute"}</Button>
                  {result && (
                    <div className="space-y-3 border-t border-line pt-3">
                      <StepList steps={result.steps} />
                      <div className="whitespace-pre-wrap rounded-sm border border-line bg-bg p-3 text-[13px] leading-6">{result.result}</div>
                    </div>
                  )}
                </div>
              </Section>
            )}
            <Section title="Task history">
              {!data || data.runs.length === 0 ? <Empty>No tasks executed yet.</Empty> : (
                <ul className="divide-y divide-line">
                  {data.runs.slice(0, 8).map((r) => (
                    <li key={r.id} className="px-4 py-2.5 text-[13px]">
                      <div className="flex items-center justify-between gap-3"><span className="truncate">{r.task}</span><Badge tone={r.status === "completed" ? "ok" : r.status === "failed" ? "err" : "warn"}>{r.status}</Badge></div>
                      <div className="text-[11px] text-muted">{r.agentId} · {r.steps.length} steps · {fmtTime(r.createdAt)}{r.error && <span className="text-err"> · {r.error}</span>}</div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        </div>

        <Section title="Tools" hint={`File tools are confined to the sandbox: ${audit?.workspace ?? "data/workspace"}`}>
          <table className="w-full text-[13px]">
            <tbody className="divide-y divide-line">
              {data?.tools.map((t) => (
                <tr key={t.id}>
                  <td className="px-4 py-2 font-mono text-xs">{t.id}</td>
                  <td className="text-muted">{t.description}</td>
                  <td className="px-4 text-right">{t.permissions.map((p) => <Badge key={p} tone={t.dangerous ? "warn" : "muted"}>{p}</Badge>)} {t.dangerous && <ShieldAlert size={13} className="inline text-warn" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section title="Audit log" hint="Every tool call by agents or users is recorded.">
          {!audit || audit.audit.length === 0 ? <Empty>No tool calls yet.</Empty> : (
            <ul className="divide-y divide-line text-xs">
              {audit.audit.slice(0, 12).map((a) => (
                <li key={a.id} className="flex items-center justify-between px-4 py-1.5">
                  <span><Badge tone={a.ok ? "ok" : "err"}>{a.ok ? "ok" : "denied"}</Badge> <span className="font-mono">{a.action}</span> <span className="text-muted">by {a.actor}{a.target ? ` · ${a.target}` : ""}{a.detail?.error ? ` · ${a.detail.error}` : ""}</span></span>
                  <span className="text-muted">{fmtTime(a.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </PageBody>
    </Page>
  );
}
