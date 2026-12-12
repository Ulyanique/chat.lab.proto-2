"use client";

import { useRef, useState } from "react";
import { FileText, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { api, fmtBytes, fmtTime, useApi } from "@/lib/api";
import { Badge, Button, Empty, ErrorNote, Field, Page, PageBody, PageHeader, Section, cx, inputCls } from "@/components/ui";

interface Doc {
  id: string;
  title: string;
  filename: string | null;
  sourceUrl: string | null;
  size: number;
  status: "pending" | "indexing" | "indexed" | "error";
  error: string | null;
  chunkCount: number;
  createdAt: string;
}
interface Hit {
  documentId: string;
  title: string;
  chunkIndex: number;
  score: number;
  text: string;
}
interface Edge {
  id: string;
  subject: string;
  predicate: string;
  object: string;
  evidence: string;
  documentId: string;
  sourceTitle: string;
  sourceUrl: string | null;
}

const tone = { pending: "muted", indexing: "warn", indexed: "ok", error: "err" } as const;

export function KnowledgePage() {
  const { data, error, reload } = useApi<{ documents: Doc[]; stats: { documents: number; chunks: number; pending: number; errors: number } }>("/api/knowledge", 3000);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [note, setNote] = useState({ title: "", text: "" });
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [entity, setEntity] = useState("");
  const [edges, setEdges] = useState<Edge[] | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const upload = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    setUploading(true);
    setErr(null);
    setMsg(null);
    try {
      const fd = new FormData();
      list.forEach((f) => fd.append("files", f));
      const r = await api<{ imported: { title: string; relationCount?: number; error?: string }[] }>("/api/knowledge/import", { method: "POST", body: fd });
      const bad = r.imported.filter((i) => i.error);
      if (bad.length) setErr(bad.map((b) => `${b.title}: ${b.error}`).join(" · "));
      const ok = r.imported.length - bad.length;
      if (ok) {
        const links = r.imported.reduce((sum, item) => sum + (item.relationCount ?? 0), 0);
        setMsg(`${ok} document(s) imported — indexing in background.${links ? ` Extracted ${links} source-backed article links.` : ""}`);
      }
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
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

  const search = () =>
    act(async () => {
      if (!q.trim()) return setHits(null);
      setHits((await api<{ hits: Hit[] }>(`/api/knowledge/search?q=${encodeURIComponent(q)}`)).hits);
    });

  const exploreGraph = () =>
    act(async () => {
      const term = entity.trim();
      if (!term) return setEdges(null);
      setEdges((await api<{ edges: Edge[] }>(`/api/knowledge/graph?entity=${encodeURIComponent(term)}`)).edges);
    });

  return (
    <Page>
      <PageHeader
        title="Knowledge"
        subtitle="A source-grounded knowledge base, separate from personal memory. Upload saved Wikipedia article HTML to build an inspectable article-link graph."
        actions={data && <span className="text-xs text-muted">{data.stats.documents} docs · {data.stats.chunks} chunks</span>}
      />
      <PageBody>
        <ErrorNote error={err ?? error} />
        {msg && <div className="rounded-sm border border-ok/30 bg-ok/10 px-3 py-2 text-xs text-ok">{msg}</div>}

        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); void upload(e.dataTransfer.files); }}
          onClick={() => input.current?.click()}
          className={cx("flex cursor-pointer flex-col items-center gap-1.5 rounded-md border border-dashed px-4 py-8 text-center text-xs", drag ? "border-accent bg-accent/5 text-fg" : "border-line text-muted hover:border-muted/60")}
        >
          <Upload size={18} />
          {uploading ? "Uploading…" : "Drop files here or click to choose"}
          <input ref={input} type="file" multiple className="hidden" onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = ""; }} />
        </div>

        <Section title="Search" hint="Hybrid semantic + keyword search over indexed documents.">
          <div className="p-4">
            <div className="flex gap-2">
              <input className={inputCls} placeholder="Search the knowledge base…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void search()} />
              <Button onClick={() => void search()}><Search size={13} /> Search</Button>
            </div>
            {hits && (
              <div className="mt-4 space-y-3">
                {hits.length === 0 && <div className="text-xs text-muted">No matching passages.</div>}
                {hits.map((h, i) => (
                  <div key={i} className="border-l-2 border-accent/50 pl-3 text-[13px]">
                    <div className="flex items-center gap-2 text-xs"><FileText size={12} className="text-accent" /> {h.title} <span className="text-muted">· fragment {h.chunkIndex + 1} · score {Math.round(h.score * 100) / 100}</span></div>
                    <p className="mt-1 whitespace-pre-wrap text-muted">{h.text.slice(0, 420)}{h.text.length > 420 ? "…" : ""}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Section>

        <Section title="Article link graph" hint="Start with an article title. Edges mean “this page links to that page”; each one retains its source and link text. They are references, not verified facts.">
          <div className="p-4">
            <div className="flex gap-2">
              <input className={inputCls} placeholder="Article title, e.g. Los Angeles" value={entity} onChange={(e) => setEntity(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void exploreGraph()} />
              <Button onClick={() => void exploreGraph()}><Search size={13} /> Explore</Button>
            </div>
            {edges && (
              <div className="mt-4 space-y-2">
                {edges.length === 0 && <div className="text-xs text-muted">No imported article links for this title.</div>}
                {edges.map((edge) => (
                  <div key={edge.id} className="rounded-sm border border-line px-3 py-2 text-xs">
                    <div><span className="font-medium">{edge.subject}</span> <span className="text-muted">— links to →</span> <span className="font-medium">{edge.object}</span></div>
                    <div className="mt-1 text-muted">Anchor: “{edge.evidence}” · from {edge.sourceTitle}
                      {edge.sourceUrl && <> · <a className="text-accent hover:underline" href={edge.sourceUrl} target="_blank" rel="noreferrer">open source</a></>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Section>

        <Section title="Documents">
          {!data || data.documents.length === 0 ? (
            <Empty>No documents yet.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {data.documents.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-4 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-[13px]">{d.title}</div>
                    <div className="mt-0.5 text-[11px] text-muted">{fmtBytes(d.size)} · {d.chunkCount} chunks · {fmtTime(d.createdAt)}{d.error && <span className="text-err"> · {d.error}</span>}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge tone={tone[d.status]}>{d.status}</Badge>
                    <Button size="sm" variant="ghost" title="Re-index" onClick={() => act(() => api(`/api/knowledge/${d.id}`, { method: "POST" }))}><RefreshCw size={13} /></Button>
                    <Button size="sm" variant="ghost" title="Delete" onClick={() => confirm(`Delete "${d.title}" and its index?`) && act(() => api(`/api/knowledge/${d.id}`, { method: "DELETE" }))}><Trash2 size={13} className="text-err" /></Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Add a text note">
          <div className="space-y-3 p-4">
            <Field label="Title"><input className={inputCls} value={note.title} onChange={(e) => setNote({ ...note, title: e.target.value })} /></Field>
            <Field label="Text"><textarea className={cx(inputCls, "min-h-28")} value={note.text} onChange={(e) => setNote({ ...note, text: e.target.value })} /></Field>
            <Button disabled={!note.text.trim()} onClick={() => act(async () => { await api("/api/knowledge/import", { method: "POST", body: note }); setNote({ title: "", text: "" }); })}>Import note</Button>
          </div>
        </Section>
      </PageBody>
    </Page>
  );
}
