"use client";

import { useState } from "react";
import { Brain, Check, ChevronDown, ChevronRight, Copy, FileText, Pencil, RefreshCw, ThumbsDown, ThumbsUp } from "lucide-react";
import { Button, cx, inputCls } from "@/components/ui";
import { Markdown } from "./Markdown";
import { useChat, type UiMessage } from "./store";

function IconBtn({ title, active, onClick, children, disabled }: { title: string; active?: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cx("rounded-sm p-1 text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30", active && "text-accent")}
    >
      {children}
    </button>
  );
}

export function MessageItem({ m, isLast }: { m: UiMessage; isLast: boolean }) {
  const { edit, regenerate, rate, generating } = useChat();
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.content);
  const [showCtx, setShowCtx] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [correction, setCorrection] = useState(m.correction ?? "");

  const copy = () => {
    void navigator.clipboard.writeText(m.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (m.role === "user") {
    return (
      <div className="group flex flex-col items-end">
        {editing ? (
          <div className="w-full max-w-[85%] space-y-2">
            <textarea className={cx(inputCls, "min-h-24 resize-y")} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
              <Button
                size="sm"
                variant="primary"
                disabled={!draft.trim()}
                onClick={() => {
                  setEditing(false);
                  void edit(m.id, draft);
                }}
              >
                Save & regenerate
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-md border border-line bg-surface-2 px-3.5 py-2.5 text-[14px] leading-6">{m.content}</div>
            <div className="mt-1 flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
              <IconBtn title="Copy" onClick={copy}>{copied ? <Check size={13} /> : <Copy size={13} />}</IconBtn>
              <IconBtn title="Edit" disabled={generating} onClick={() => { setDraft(m.content); setEditing(true); }}><Pencil size={13} /></IconBtn>
            </div>
          </>
        )}
      </div>
    );
  }

  const sources = m.meta.sources ?? [];
  const memory = m.meta.memory ?? [];
  return (
    <div className="group">
      <div className="mb-1 flex items-center gap-2 text-[11px] uppercase tracking-wider text-muted">
        <span className="text-accent">●</span> Assistant
        {m.meta.model && <span className="normal-case tracking-normal text-muted/70">{m.meta.model}</span>}
      </div>
      {m.content ? (
        <div className={cx(m.streaming && "caret")}>
          <Markdown>{m.content}</Markdown>
        </div>
      ) : (
        <div className="text-xs text-muted caret">Thinking</div>
      )}
      {m.meta.aborted && <div className="mt-1 text-xs text-warn">Generation stopped</div>}

      {(sources.length > 0 || memory.length > 0) && (
        <div className="mt-3 text-xs">
          <button className="flex items-center gap-1 text-muted hover:text-fg" onClick={() => setShowCtx((v) => !v)}>
            {showCtx ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            Context used: {sources.length} source{sources.length === 1 ? "" : "s"}, {memory.length} memor{memory.length === 1 ? "y" : "ies"}
          </button>
          {showCtx && (
            <div className="mt-2 space-y-1.5 border-l border-line pl-3">
              {sources.map((s, i) => (
                <div key={i} className="text-muted">
                  <span className="inline-flex items-center gap-1 text-fg"><FileText size={11} /> [{i + 1}] {s.title}</span>
                  <span className="ml-1 text-muted/70">· score {s.score}</span>
                  <div className="text-muted/80">{s.snippet}…</div>
                </div>
              ))}
              {memory.map((x) => (
                <div key={x.id} className="text-muted">
                  <span className="inline-flex items-center gap-1 text-fg"><Brain size={11} /> {x.type}</span> {x.content}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {!m.streaming && m.content && (
        <>
          <div className="mt-2 flex items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
            <IconBtn title="Copy" onClick={copy}>{copied ? <Check size={13} /> : <Copy size={13} />}</IconBtn>
            <IconBtn title="Good answer" active={m.rating === 1} onClick={() => void rate(m.id, m.rating === 1 ? 0 : 1)}><ThumbsUp size={13} /></IconBtn>
            <IconBtn title="Bad answer / correct it" active={m.rating === -1} onClick={() => { void rate(m.id, -1, m.correction ?? undefined); setCorrecting(true); }}><ThumbsDown size={13} /></IconBtn>
            {isLast && <IconBtn title="Regenerate" disabled={generating} onClick={() => void regenerate()}><RefreshCw size={13} /></IconBtn>}
            {m.meta.tokensPerSec ? (
              <span className="ml-2 text-[11px] text-muted/70">{m.meta.tokens} tok · {m.meta.tokensPerSec} tok/s</span>
            ) : null}
          </div>
          {(correcting || (m.rating === -1 && m.correction)) && (
            <div className="mt-2 space-y-2">
              <textarea
                className={cx(inputCls, "min-h-20 resize-y")}
                placeholder="Optional: write the correct answer. It becomes a training example."
                value={correction}
                onChange={(e) => setCorrection(e.target.value)}
              />
              <div className="flex gap-2">
                <Button size="sm" variant="primary" onClick={() => { void rate(m.id, -1, correction); setCorrecting(false); }}>Save correction</Button>
                <Button size="sm" variant="ghost" onClick={() => setCorrecting(false)}>Close</Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
