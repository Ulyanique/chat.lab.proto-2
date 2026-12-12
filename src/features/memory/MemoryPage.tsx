"use client";

import { useState } from "react";
import { Archive, Pin, PinOff, Search, Trash2, Pencil } from "lucide-react";
import { api, fmtTime, useApi } from "@/lib/api";
import { Badge, Button, Empty, ErrorNote, Page, PageBody, PageHeader, Section, Toggle, cx, inputCls } from "@/components/ui";

interface Rec {
  id: string;
  type: string;
  content: string;
  confidence: number;
  importance: number;
  pinned: boolean;
  tags: string[];
  updatedAt: string;
  lastAccessedAt: string | null;
  accessCount: number;
  status: string;
}
interface List {
  records: Rec[];
  stats: { total: number; archived: number; byType: Record<string, number> };
}
interface Settings {
  memory: { enabled: boolean; autoExtract: boolean; disabledTypes: string[]; retrieveLimit: number; forgetAfterDays: number };
}

const TYPES = ["all", "profile", "semantic", "episodic", "procedural"] as const;
const TYPE_HELP: Record<string, string> = {
  profile: "Preferences & personal context",
  semantic: "Facts and concepts",
  episodic: "Past conversations & events",
  procedural: "How to do things / style rules",
};

export function MemoryPage() {
  const [type, setType] = useState<(typeof TYPES)[number]>("all");
  const [archived, setArchived] = useState(false);
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ query: string; hits: { id: string; score: number }[] } | null>(null);
  const hits = result?.query === q.trim() ? result.hits : null;
  const url = `/api/memory?status=${archived ? "archived" : "active"}${type !== "all" ? `&type=${type}` : ""}`;
  const { data, error, reload } = useApi<List>(url, 10000);
  const { data: settings, reload: reloadSettings } = useApi<Settings>("/api/settings");
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [add, setAdd] = useState({ type: "semantic", content: "" });

  const act = async (fn: () => Promise<unknown>) => {
    setErr(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  };

  const search = () =>
    act(async () => {
      const query = q.trim();
      if (!query) return setResult(null);
      const r = await api<{ hits: NonNullable<typeof hits> }>("/api/memory/search", { method: "POST", body: { query } });
      setResult({ query, hits: r.hits });
    });

  const patchSettings = async (memory: Partial<Settings["memory"]>) => {
    await api("/api/settings", { method: "PUT", body: { memory } });
    await reloadSettings();
  };

  const list = hits ? data?.records.filter((r) => hits.some((h) => h.id === r.id)) ?? [] : data?.records ?? [];
  const score = (id: string) => hits?.find((h) => h.id === id)?.score;

  return (
    <Page>
      <PageHeader title="Memory" subtitle="Structured long-term memory. Everything here can be edited, pinned or deleted." />
      <PageBody>
        <ErrorNote error={err ?? error} />

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-sm border border-line">
            {TYPES.map((t) => (
              <button key={t} onClick={() => setType(t)} className={cx("px-2.5 py-1 text-xs capitalize", type === t ? "bg-surface-2 text-fg" : "text-muted hover:text-fg")}>
                {t}{t !== "all" && data?.stats.byType[t] ? <span className="ml-1 text-muted">{data.stats.byType[t]}</span> : null}
              </button>
            ))}
          </div>
          <div className="relative min-w-52 flex-1">
            <Search size={13} className="absolute left-2.5 top-2 text-muted" />
            <input className={cx(inputCls, "pl-8")} placeholder="Semantic search in memory… (Enter)" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void search()} />
          </div>
          <Toggle checked={archived} onChange={setArchived} label="Archived" />
        </div>

        <Section title={`${archived ? "Archived" : "Active"} records`} hint={data ? `${data.stats.total} active · ${data.stats.archived} archived` : undefined}>
          {list.length === 0 ? (
            <Empty>{hits ? "Nothing relevant found." : archived ? "No archived records." : "Memory is empty. Tell the assistant “remember that …” or let it learn from conversations."}</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {list.map((r) => (
                <li key={r.id} className="px-4 py-3">
                  {editing === r.id ? (
                    <div className="space-y-2">
                      <textarea className={cx(inputCls, "min-h-16")} value={draft} onChange={(e) => setDraft(e.target.value)} />
                      <div className="flex gap-2">
                        <Button size="sm" variant="primary" onClick={() => act(async () => { await api(`/api/memory/${r.id}`, { method: "PATCH", body: { content: draft } }); setEditing(null); })}>Save</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-[13.5px] leading-5">{r.pinned && <Pin size={11} className="mr-1 inline text-accent" />}{r.content}</div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                          <Badge tone="accent">{r.type}</Badge>
                          <span>importance {Math.round(r.importance * 100)}%</span>
                          <span>· confidence {Math.round(r.confidence * 100)}%</span>
                          <span>· used {r.accessCount}×</span>
                          <span>· {fmtTime(r.updatedAt)}</span>
                          {r.tags.filter((t) => !t.startsWith("conv:")).map((t) => <Badge key={t}>{t}</Badge>)}
                          {score(r.id) !== undefined && <Badge tone="ok">match {Math.round(score(r.id)! * 100)}%</Badge>}
                        </div>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button size="sm" variant="ghost" title="Pin" onClick={() => act(() => api(`/api/memory/${r.id}`, { method: "PATCH", body: { pinned: !r.pinned } }))}>{r.pinned ? <PinOff size={13} /> : <Pin size={13} />}</Button>
                        <Button size="sm" variant="ghost" title="Edit" onClick={() => { setEditing(r.id); setDraft(r.content); }}><Pencil size={13} /></Button>
                        <Button size="sm" variant="ghost" title={archived ? "Restore" : "Archive"} onClick={() => act(() => api(`/api/memory/${r.id}`, { method: "PATCH", body: { status: archived ? "active" : "archived" } }))}><Archive size={13} /></Button>
                        <Button size="sm" variant="ghost" title="Delete" onClick={() => confirm("Delete this record permanently?") && act(() => api(`/api/memory/${r.id}`, { method: "DELETE" }))}><Trash2 size={13} className="text-err" /></Button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <div className="grid gap-6 md:grid-cols-2">
          <Section title="Add a record">
            <div className="space-y-3 p-4">
              <select className={inputCls} value={add.type} onChange={(e) => setAdd({ ...add, type: e.target.value })}>
                {TYPES.filter((t) => t !== "all").map((t) => <option key={t} value={t}>{t} — {TYPE_HELP[t]}</option>)}
              </select>
              <textarea className={cx(inputCls, "min-h-16")} placeholder="Fact to remember…" value={add.content} onChange={(e) => setAdd({ ...add, content: e.target.value })} />
              <Button disabled={!add.content.trim()} onClick={() => act(async () => { await api("/api/memory", { method: "POST", body: add }); setAdd({ ...add, content: "" }); })}>Save to memory</Button>
            </div>
          </Section>

          <Section title="Memory policy" hint="What the system is allowed to remember automatically.">
            {settings && (
              <div className="space-y-3 p-4">
                <Toggle checked={settings.memory.enabled} onChange={(v) => void patchSettings({ enabled: v })} label="Memory enabled" hint="When off, nothing is saved or recalled." />
                <Toggle checked={settings.memory.autoExtract} onChange={(v) => void patchSettings({ autoExtract: v })} label="Extract facts from conversations automatically" />
                <div className="text-xs text-muted">Allowed types</div>
                {(["profile", "semantic", "episodic", "procedural"] as const).map((t) => (
                  <Toggle
                    key={t}
                    checked={!settings.memory.disabledTypes.includes(t)}
                    onChange={(v) => void patchSettings({ disabledTypes: v ? settings.memory.disabledTypes.filter((x) => x !== t) : [...settings.memory.disabledTypes, t] })}
                    label={t}
                    hint={TYPE_HELP[t]}
                  />
                ))}
                <p className="text-[11px] text-muted">Unpinned, low-importance records unused for {settings.memory.forgetAfterDays} days are archived automatically.</p>
              </div>
            )}
          </Section>
        </div>
      </PageBody>
    </Page>
  );
}
