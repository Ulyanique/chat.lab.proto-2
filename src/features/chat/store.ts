"use client";

import { create } from "zustand";
import { api } from "@/lib/api";
import type { ChatEvent } from "@/modules/chat/engine";
import type { MessageMeta } from "@/db/schema";

export interface Conversation {
  id: string;
  title: string;
  updatedAt: string;
}

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  meta: MessageMeta;
  rating?: number | null;
  correction?: string | null;
  streaming?: boolean;
}

interface ChatState {
  conversations: Conversation[];
  activeId: string | null;
  messages: UiMessage[];
  generating: boolean;
  error: string | null;
  useMemory: boolean;
  useKnowledge: boolean;
  controller: AbortController | null;

  loadConversations(): Promise<void>;
  open(id: string | null): Promise<void>;
  send(content: string, attachments?: { name: string; text: string }[]): Promise<void>;
  edit(messageId: string, content: string): Promise<void>;
  regenerate(): Promise<void>;
  stop(): void;
  remove(id: string): Promise<void>;
  rename(id: string, title: string): Promise<void>;
  rate(messageId: string, rating: number, correction?: string): Promise<void>;
  setToggle(k: "useMemory" | "useKnowledge", v: boolean): void;
}

/** Reads an SSE stream produced by POST /api/chat/:id/message. */
async function readStream(res: Response, onEvent: (e: ChatEvent) => void) {
  if (!res.body) throw new Error("No response stream");
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const line = frame.split("\n").find((l) => l.startsWith("data:"));
      if (line) onEvent(JSON.parse(line.slice(5)) as ChatEvent);
    }
  }
}

export const useChat = create<ChatState>((set, get) => {
  /** Runs one streamed exchange against the API and folds events into state. */
  async function stream(convId: string, body: Record<string, unknown>) {
    const controller = new AbortController();
    set({ generating: true, error: null, controller });
    const placeholderId = "stream-" + Date.now();
    try {
      const res = await fetch(`/api/chat/${convId}/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ useMemory: get().useMemory, useKnowledge: get().useKnowledge, ...body }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(j?.error?.message ?? `Request failed (${res.status})`);
      }
      await readStream(res, (e) => {
        if (e.type === "start") {
          set((s) => {
            const msgs = s.messages.filter((m) => !m.id.startsWith("tmp-"));
            const idx = msgs.findIndex((m) => m.id === e.userMessage.id);
            if (idx >= 0) msgs[idx] = { ...msgs[idx], content: e.userMessage.content };
            else msgs.push({ id: e.userMessage.id, role: "user", content: e.userMessage.content, meta: {} });
            msgs.push({ id: placeholderId, role: "assistant", content: "", meta: {}, streaming: true });
            return { messages: msgs };
          });
        } else if (e.type === "context") {
          set((s) => ({
            messages: s.messages.map((m) => (m.id === placeholderId ? { ...m, meta: { ...m.meta, model: e.model, sources: e.sources, memory: e.memory } } : m)),
          }));
        } else if (e.type === "delta") {
          set((s) => ({ messages: s.messages.map((m) => (m.id === placeholderId ? { ...m, content: m.content + e.text } : m)) }));
        } else if (e.type === "done") {
          set((s) => ({
            messages: s.messages.map((m) => (m.id === placeholderId ? { id: e.message.id, role: "assistant", content: e.message.content, meta: e.message.meta } : m)),
            conversations: s.conversations.map((c) => (c.id === convId ? { ...c, title: e.title } : c)),
          }));
        } else if (e.type === "error") {
          set({ error: e.message });
        }
      });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) set({ error: e instanceof Error ? e.message : "Generation failed" });
    } finally {
      set((s) => ({
        generating: false,
        controller: null,
        messages: s.messages.filter((m) => !(m.id === placeholderId && !m.content)).map((m) => (m.id === placeholderId ? { ...m, streaming: false, meta: { ...m.meta, aborted: controller.signal.aborted || undefined } } : m)),
      }));
      // Pick up persisted ids / titles after the exchange (the partial answer is saved on abort too).
      await get().loadConversations();
      if (get().activeId === convId && !get().generating) {
        const d = await api<{ messages: UiMessage[] }>(`/api/chat/${convId}`).catch(() => null);
        if (d && get().activeId === convId) set({ messages: d.messages });
      }
    }
  }

  return {
    conversations: [],
    activeId: null,
    messages: [],
    generating: false,
    error: null,
    useMemory: true,
    useKnowledge: true,
    controller: null,

    async loadConversations() {
      const d = await api<{ conversations: Conversation[] }>("/api/chat").catch(() => null);
      if (d) set({ conversations: d.conversations });
    },

    async open(id) {
      if (get().generating && get().activeId === id) return;
      if (!id) {
        set({ activeId: null, messages: [], error: null });
        return;
      }
      set({ activeId: id, error: null });
      try {
        const d = await api<{ messages: UiMessage[] }>(`/api/chat/${id}`);
        if (get().activeId === id) set({ messages: d.messages });
      } catch (e) {
        set({ messages: [], error: e instanceof Error ? e.message : "Cannot open conversation" });
      }
    },

    async send(content, attachments) {
      if (get().generating || !content.trim()) return;
      let id = get().activeId;
      if (!id) {
        const { conversation } = await api<{ conversation: Conversation }>("/api/chat", { method: "POST", body: {} });
        id = conversation.id;
        set((s) => ({ activeId: id, conversations: [conversation, ...s.conversations] }));
        window.history.replaceState(null, "", `/chat/${id}`);
      }
      set((s) => ({ messages: [...s.messages, { id: "tmp-" + Date.now(), role: "user", content, meta: {} }] }));
      await stream(id, { content, mode: "send", attachments });
    },

    async edit(messageId, content) {
      const id = get().activeId;
      if (!id || get().generating) return;
      set((s) => {
        const i = s.messages.findIndex((m) => m.id === messageId);
        return { messages: s.messages.slice(0, i + 1).map((m) => (m.id === messageId ? { ...m, content } : m)) };
      });
      await stream(id, { content, mode: "edit", editMessageId: messageId });
    },

    async regenerate() {
      const id = get().activeId;
      if (!id || get().generating) return;
      set((s) => ({ messages: s.messages.at(-1)?.role === "assistant" ? s.messages.slice(0, -1) : s.messages }));
      await stream(id, { mode: "regenerate" });
    },

    stop() {
      get().controller?.abort();
    },

    async remove(id) {
      await api(`/api/chat/${id}`, { method: "DELETE" });
      set((s) => ({ conversations: s.conversations.filter((c) => c.id !== id) }));
      if (get().activeId === id) set({ activeId: null, messages: [] });
    },

    async rename(id, title) {
      const { conversation } = await api<{ conversation: Conversation }>(`/api/chat/${id}`, { method: "PATCH", body: { title } });
      set((s) => ({ conversations: s.conversations.map((c) => (c.id === id ? { ...c, title: conversation.title } : c)) }));
    },

    async rate(messageId, rating, correction) {
      await api("/api/learning/feedback", { method: "POST", body: { messageId, rating, correction } });
      set((s) => ({ messages: s.messages.map((m) => (m.id === messageId ? { ...m, rating: rating === 0 ? null : rating, correction: correction ?? m.correction } : m)) }));
    },

    setToggle(k, v) {
      set({ [k]: v } as Pick<ChatState, "useMemory" | "useKnowledge">);
    },
  };
});
