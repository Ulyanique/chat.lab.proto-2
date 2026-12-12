"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Brain, BookOpen, Paperclip, Square, X } from "lucide-react";
import { cx } from "@/components/ui";
import { MessageItem } from "./MessageItem";
import { useChat } from "./store";

const TEXT_EXT = /\.(txt|md|markdown|json|csv|ts|tsx|js|jsx|py|html|css|sql|yml|yaml|toml|log|rs|go|java|c|cpp|h|sh)$/i;

function Toggle({ on, onClick, icon, label }: { on: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      className={cx("inline-flex items-center gap-1 rounded-sm border px-2 py-1 text-[11px]", on ? "border-accent/40 text-accent" : "border-line text-muted hover:text-fg")}
      title={`${label}: ${on ? "on" : "off"}`}
    >
      {icon} {label} {on ? "on" : "off"}
    </button>
  );
}

export function ChatView({ conversationId }: { conversationId?: string }) {
  const { messages, generating, error, open, send, stop, useMemory, useKnowledge, setToggle } = useChat();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<{ name: string; text: string }[]>([]);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void open(conversationId ?? null);
  }, [conversationId, open]);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const submit = () => {
    if (!text.trim() || generating) return;
    const t = text;
    const att = files;
    setText("");
    setFiles([]);
    stick.current = true;
    void send(t, att);
  };

  const addFiles = async (list: FileList | null) => {
    setFileErr(null);
    for (const f of Array.from(list ?? [])) {
      if (!TEXT_EXT.test(f.name) || f.size > 200_000) {
        setFileErr(`${f.name}: only text/code files up to 200 KB can be attached to a message. Use Knowledge for PDF/DOCX.`);
        continue;
      }
      setFiles((p) => [...p, { name: f.name, text: "" }]);
      const content = await f.text();
      setFiles((p) => p.map((x) => (x.name === f.name ? { ...x, text: content } : x)));
    }
  };

  const empty = messages.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {empty ? (
          <div className="mx-auto flex h-full max-w-2xl flex-col justify-center px-6 text-center">
            <div className="text-lg font-semibold">What can I help with?</div>
            <p className="mt-2 text-xs leading-5 text-muted">
              Runs entirely on this computer. Conversations, memory and documents never leave local storage.
              <br />
              Tell me something to remember (“remember that I prefer short answers”), or import documents in Knowledge.
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-7 px-6 py-6">
            {messages.map((m, i) => (
              <MessageItem key={m.id} m={m} isLast={i === messages.length - 1} />
            ))}
            {error && <div className="rounded-sm border border-err/40 bg-err/10 px-3 py-2 text-xs text-err">{error}</div>}
          </div>
        )}
      </div>

      <div className="border-t border-line bg-bg px-6 py-3">
        <div className="mx-auto max-w-3xl">
          {empty && error && <div className="mb-2 rounded-sm border border-err/40 bg-err/10 px-3 py-2 text-xs text-err">{error}</div>}
          {fileErr && <div className="mb-2 text-xs text-warn">{fileErr}</div>}
          {files.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {files.map((f) => (
                <span key={f.name} className="inline-flex items-center gap-1 rounded-sm border border-line bg-surface px-2 py-0.5 text-xs text-muted">
                  {f.name}
                  <button onClick={() => setFiles((p) => p.filter((x) => x.name !== f.name))}><X size={11} /></button>
                </span>
              ))}
            </div>
          )}
          <div className="rounded-md border border-line bg-surface focus-within:border-accent/60">
            <textarea
              className="block max-h-48 min-h-[44px] w-full resize-none bg-transparent px-3 pt-2.5 text-[14px] leading-6 outline-none placeholder:text-muted/70"
              placeholder="Ask anything…"
              rows={Math.min(8, Math.max(1, text.split("\n").length))}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              autoFocus
            />
            <div className="flex items-center justify-between px-2 pb-2 pt-1">
              <div className="flex items-center gap-1.5">
                <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
                <button className="rounded-sm p-1 text-muted hover:text-fg" title="Attach text file" onClick={() => fileInput.current?.click()}>
                  <Paperclip size={15} />
                </button>
                <Toggle on={useMemory} onClick={() => setToggle("useMemory", !useMemory)} icon={<Brain size={12} />} label="Memory" />
                <Toggle on={useKnowledge} onClick={() => setToggle("useKnowledge", !useKnowledge)} icon={<BookOpen size={12} />} label="Knowledge" />
              </div>
              {generating ? (
                <button onClick={stop} className="inline-flex items-center gap-1.5 rounded-sm border border-line bg-surface-2 px-2.5 py-1 text-xs hover:border-muted/50">
                  <Square size={11} fill="currentColor" /> Stop
                </button>
              ) : (
                <button
                  onClick={submit}
                  disabled={!text.trim()}
                  className="inline-flex items-center gap-1 rounded-sm bg-accent px-2.5 py-1 text-xs text-white disabled:opacity-30"
                >
                  Send <ArrowUp size={13} />
                </button>
              )}
            </div>
          </div>
          <div className="mt-1.5 text-center text-[11px] text-muted/60">
            Enter to send · Shift+Enter for a new line
          </div>
        </div>
      </div>
    </div>
  );
}
