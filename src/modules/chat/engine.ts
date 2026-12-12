import { and, asc, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { conversations, messages, type MessageMeta } from "@/db/schema";
import { getSettings } from "@/core/config";
import { AppError, notFound } from "@/core/errors";
import { createLogger } from "@/core/logger";
import { setServiceStatus } from "@/core/services";
import { bus } from "@/modules/events/bus";
import { resolveModel, routeTask, streamGenerate } from "@/modules/models/manager";
import { userActivity } from "@/modules/scheduler/scheduler";
import { buildContext } from "./context";

const log = createLogger("chat");

export type ChatEvent =
  | { type: "start"; userMessage: { id: string; content: string }; conversationId: string }
  | { type: "context"; model: string; fellBack: boolean; sources: NonNullable<MessageMeta["sources"]>; memory: NonNullable<MessageMeta["memory"]> }
  | { type: "delta"; text: string }
  | { type: "done"; message: { id: string; content: string; meta: MessageMeta }; title: string }
  | { type: "error"; message: string };

export interface ChatRequest {
  conversationId: string;
  content?: string;
  mode: "send" | "edit" | "regenerate";
  editMessageId?: string;
  useMemory: boolean;
  useKnowledge: boolean;
  signal?: AbortSignal;
}

const MAX_CONTENT = 60_000;

/** Chat Engine: persists the exchange and streams the answer as typed events. */
export async function* runChat(req: ChatRequest): AsyncGenerator<ChatEvent> {
  const [conv] = await db.select().from(conversations).where(eq(conversations.id, req.conversationId));
  if (!conv) throw notFound("Conversation");

  let userMsg: { id: string; content: string };
  if (req.mode === "regenerate") {
    const all = await db.select().from(messages).where(eq(messages.conversationId, conv.id)).orderBy(asc(messages.createdAt));
    const last = all[all.length - 1];
    if (last?.role === "assistant") await db.delete(messages).where(eq(messages.id, last.id));
    const lastUser = [...all].reverse().find((m) => m.role === "user");
    if (!lastUser) throw new AppError("Nothing to regenerate");
    userMsg = { id: lastUser.id, content: lastUser.content };
  } else if (req.mode === "edit") {
    if (!req.editMessageId || !req.content?.trim()) throw new AppError("editMessageId and content are required");
    const [target] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.id, req.editMessageId), eq(messages.conversationId, conv.id)));
    if (!target || target.role !== "user") throw notFound("Message");
    await db.delete(messages).where(and(eq(messages.conversationId, conv.id), gt(messages.createdAt, target.createdAt)));
    await db
      .update(messages)
      .set({ content: req.content.slice(0, MAX_CONTENT), meta: { ...target.meta, edited: true } })
      .where(eq(messages.id, target.id));
    userMsg = { id: target.id, content: req.content };
  } else {
    if (!req.content?.trim()) throw new AppError("Message is empty");
    const [m] = await db
      .insert(messages)
      .values({ conversationId: conv.id, role: "user", content: req.content.slice(0, MAX_CONTENT) })
      .returning({ id: messages.id, content: messages.content });
    userMsg = m;
  }
  if (req.mode !== "regenerate") void bus.emit("chat.message.received", { conversationId: conv.id, messageId: userMsg.id });
  yield { type: "start", userMessage: userMsg, conversationId: conv.id };

  const settings = await getSettings();
  const task = routeTask(userMsg.content);
  const model = await resolveModel(task);

  userActivity.begin();
  setServiceStatus("chat", "busy", model.id);
  const started = Date.now();
  let text = "";
  let tokens = 0;
  let aborted = false;
  let errorMsg: string | undefined;
  let ctx: Awaited<ReturnType<typeof buildContext>> | null = null;

  try {
    ctx = await buildContext(conv.id, {
      useMemory: req.useMemory,
      useKnowledge: req.useKnowledge,
      contextWindow: model.contextWindow,
    });
    yield { type: "context", model: model.id, fellBack: model.fellBack, sources: ctx.sources, memory: ctx.memory };

    for await (const chunk of streamGenerate(task, {
      messages: ctx.messages,
      hints: ctx.hints,
      signal: req.signal,
      temperature: settings.generation.temperature,
    })) {
      if (req.signal?.aborted) {
        aborted = true;
        break;
      }
      if (chunk.text) {
        text += chunk.text;
        yield { type: "delta", text: chunk.text };
      }
      if (chunk.tokens) tokens = chunk.tokens;
    }
    if (req.signal?.aborted) aborted = true;
  } catch (e) {
    if (req.signal?.aborted || (e instanceof Error && e.name === "AbortError")) aborted = true;
    else {
      errorMsg = e instanceof Error ? e.message : String(e);
      log.error("generation failed", e);
      void bus.emit("model.error", { modelId: model.id, error: errorMsg });
    }
  } finally {
    userActivity.end();
    setServiceStatus("chat", "idle");
  }

  const durationMs = Date.now() - started;
  if (!tokens) tokens = Math.ceil(text.length / 4);
  const meta: MessageMeta = {
    model: model.id,
    provider: model.provider,
    tokens,
    durationMs,
    tokensPerSec: Math.round((tokens / Math.max(durationMs / 1000, 0.001)) * 10) / 10,
    aborted: aborted || undefined,
    error: errorMsg,
    sources: ctx?.sources.length ? ctx.sources : undefined,
    memory: ctx?.memory.length ? ctx.memory : undefined,
  };

  if (!text && errorMsg) {
    yield { type: "error", message: errorMsg };
    return;
  }
  if (!text.trim()) {
    return; // aborted before any output: nothing to save
  }

  const [saved] = await db
    .insert(messages)
    .values({ conversationId: conv.id, role: "assistant", content: text, meta })
    .returning({ id: messages.id });

  let title = conv.title;
  if (title === "New chat") {
    title = userMsg.content.replace(/```[\s\S]*?```/g, "").replace(/\s+/g, " ").trim().slice(0, 48) || "New chat";
  }
  await db.update(conversations).set({ title, updatedAt: new Date() }).where(eq(conversations.id, conv.id));
  void bus.emit("chat.response.generated", { conversationId: conv.id, messageId: saved.id, userMessageId: userMsg.id });
  yield { type: "done", message: { id: saved.id, content: text, meta }, title };
}
