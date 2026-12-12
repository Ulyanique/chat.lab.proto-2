"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bot, BookOpen, Brain, Cpu, GraduationCap, Menu, MessageSquare, Pencil, Plus, Settings, Trash2, Activity, X,
} from "lucide-react";
import { useApi } from "@/lib/api";
import { cx, Dot } from "@/components/ui";
import { useChat } from "@/features/chat/store";

interface Status {
  status: "online" | "degraded" | "error";
  version: string;
  model: { id: string; fellBack: boolean; llmConnected: boolean };
  memoryEnabled: boolean;
  providers: { id: string; online: boolean }[];
  queue: { queued: number; running: number; failed: number; paused: string | null };
}

const NAV = [
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/models", label: "Models", icon: Cpu },
  { href: "/memory", label: "Memory", icon: Brain },
  { href: "/knowledge", label: "Knowledge", icon: BookOpen },
  { href: "/learning", label: "Learning", icon: GraduationCap },
  { href: "/agents", label: "Agents", icon: Bot },
  { href: "/system", label: "System", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
];

function ConversationList({ onNavigate }: { onNavigate: () => void }) {
  const { conversations, activeId, loadConversations, remove, rename } = useChat();
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
      <div className="px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted">Conversations</div>
      {conversations.length === 0 && <div className="px-2 py-2 text-xs text-muted/70">No conversations yet</div>}
      {conversations.map((c) => (
        <div
          key={c.id}
          className={cx("group flex items-center gap-1 rounded-sm px-2 py-1.5 text-[13px]", activeId === c.id ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg")}
        >
          {editing === c.id ? (
            <input
              className="w-full bg-bg px-1 text-[13px] outline-none ring-1 ring-accent/60"
              value={title}
              autoFocus
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => setEditing(null)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void rename(c.id, title);
                  setEditing(null);
                }
                if (e.key === "Escape") setEditing(null);
              }}
            />
          ) : (
            <>
              <button
                className="min-w-0 flex-1 truncate text-left"
                onClick={() => {
                  router.push(`/chat/${c.id}`);
                  onNavigate();
                }}
              >
                {c.title}
              </button>
              <button className="hidden text-muted hover:text-fg group-hover:block" title="Rename" onClick={() => { setTitle(c.title); setEditing(c.id); }}>
                <Pencil size={12} />
              </button>
              <button
                className="hidden text-muted hover:text-err group-hover:block"
                title="Delete"
                onClick={() => {
                  if (!confirm(`Delete "${c.title}"?`)) return;
                  const wasActive = activeId === c.id;
                  void remove(c.id).then(() => wasActive && router.push("/chat"));
                }}
              >
                <Trash2 size={12} />
              </button>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { data: st, error } = useApi<Status>("/api/system/status", 5000);
  const open_ = useChat((s) => s.open);

  const online = !error && st?.status === "online";
  const degraded = !error && st?.status === "degraded";

  const newChat = () => {
    void open_(null);
    router.push("/chat");
    setOpen(false);
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-bg">
      <header className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3">
        <div className="flex items-center gap-2">
          <button className="text-muted md:hidden" onClick={() => setOpen((v) => !v)} aria-label="Menu">
            {open ? <X size={16} /> : <Menu size={16} />}
          </button>
          <span className="text-[12px] font-semibold tracking-[0.14em]">LOCAL AI CORE</span>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider">
          <Dot tone={error ? "err" : online ? "ok" : degraded ? "warn" : "muted"} />
          <span className={error ? "text-err" : online ? "text-muted" : degraded ? "text-warn" : "text-muted"}>
            {error ? "System offline" : online ? "System online" : degraded ? "Degraded" : "Connecting…"}
          </span>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside
          className={cx(
            "z-20 flex w-60 shrink-0 flex-col border-r border-line bg-surface max-md:absolute max-md:bottom-7 max-md:top-10 max-md:transition-transform",
            !open && "max-md:-translate-x-full",
          )}
        >
          <div className="p-2">
            <button onClick={newChat} className="flex w-full items-center gap-2 rounded-sm border border-line bg-surface-2 px-2.5 py-1.5 text-[13px] hover:border-muted/50">
              <Plus size={14} /> New chat
            </button>
          </div>
          <nav className="px-2 pb-1">
            {NAV.map((n) => {
              const active = pathname === n.href || pathname.startsWith(n.href + "/");
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  onClick={() => setOpen(false)}
                  className={cx("flex items-center gap-2.5 rounded-sm px-2 py-1.5 text-[13px]", active ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg")}
                >
                  <n.icon size={14} className={active ? "text-accent" : ""} />
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <div className="mx-2 border-t border-line" />
          <ConversationList onNavigate={() => setOpen(false)} />
        </aside>
        {open && <div className="fixed inset-0 z-10 bg-black/50 md:hidden" onClick={() => setOpen(false)} />}
        <main className="min-w-0 flex-1">{children}</main>
      </div>

      <footer className="flex h-7 shrink-0 items-center gap-5 overflow-hidden whitespace-nowrap border-t border-line bg-surface px-3 text-[11px] uppercase tracking-wider text-muted">
        <span>
          Model: <span className="text-fg">{st ? (st.model.llmConnected ? st.model.id.split(":").slice(1).join(":") : "built-in (no LLM)") : "…"}</span>
        </span>
        <span>
          Memory: <span className={st?.memoryEnabled ? "text-ok" : "text-muted"}>{st?.memoryEnabled ? "on" : "off"}</span>
        </span>
        <span className="max-sm:hidden">
          Jobs: <span className="text-fg">{st ? `${st.queue.running + st.queue.queued}` : "…"}</span>
          {st?.queue.paused && <span className="text-warn"> (paused)</span>}
        </span>
        <span className="max-sm:hidden">
          Offline-ready: <span className="text-ok">yes</span>
        </span>
        <span className="ml-auto">v{st?.version ?? "1.0.0"}</span>
      </footer>
    </div>
  );
}
