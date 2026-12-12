import { db } from "@/db";
import { events } from "@/db/schema";
import { createLogger } from "@/core/logger";

const log = createLogger("event-bus");

/** Typed event catalogue. Modules communicate only through these events. */
export interface EventMap {
  "system.started": Record<string, never>;
  "system.stopped": Record<string, never>;
  "chat.created": { conversationId: string };
  "chat.message.received": { conversationId: string; messageId: string };
  "chat.response.generated": { conversationId: string; messageId: string; userMessageId: string | null };
  "memory.record.created": { id: string; type: string };
  "memory.record.updated": { id: string };
  "knowledge.document.imported": { documentId: string };
  "knowledge.index.completed": { documentId: string; chunks: number };
  "learning.feedback.received": { messageId: string; rating: number };
  "learning.dataset.created": { datasetId: string; version: number };
  "learning.training.started": { runId: string };
  "learning.training.completed": { runId: string };
  "model.loaded": { modelId: string };
  "model.unloaded": { modelId: string };
  "model.error": { modelId: string; error: string };
  "agent.task.started": { runId: string; agentId: string };
  "agent.task.completed": { runId: string; agentId: string };
  "agent.task.failed": { runId: string; agentId: string; error: string };
}

export type EventType = keyof EventMap;
type Handler<K extends EventType> = (payload: EventMap[K], meta: { eventId: string }) => Promise<void> | void;

const MAX_ATTEMPTS = 2;
const NOISY: EventType[] = []; // events that are not persisted (none yet)

class EventBus {
  private handlers = new Map<EventType, Set<Handler<never>>>();
  private seen = new Set<string>(); // idempotency guard: eventId:handlerIndex
  private recent: { type: string; at: number }[] = [];

  on<K extends EventType>(type: K, handler: Handler<K>): () => void {
    const set = this.handlers.get(type) ?? new Set();
    set.add(handler as Handler<never>);
    this.handlers.set(type, set);
    return () => set.delete(handler as Handler<never>);
  }

  /** Emits an event: persists it, then runs every handler with retries. Never throws. */
  async emit<K extends EventType>(type: K, payload: EventMap[K]): Promise<void> {
    const eventId = crypto.randomUUID();
    let failure: string | null = null;
    this.recent.push({ type, at: Date.now() });
    if (this.recent.length > 200) this.recent.shift();

    const set = this.handlers.get(type);
    let idx = 0;
    for (const h of set ?? []) {
      const guard = `${eventId}:${idx++}`;
      if (this.seen.has(guard)) continue;
      this.seen.add(guard);
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
          await (h as Handler<K>)(payload, { eventId });
          break;
        } catch (e) {
          failure = e instanceof Error ? e.message : String(e);
          log.warn(`handler for ${type} failed (attempt ${attempt})`, e);
        }
      }
    }
    if (this.seen.size > 5000) this.seen.clear();

    if (!NOISY.includes(type)) {
      try {
        await db.insert(events).values({
          id: eventId,
          type,
          payload: payload as Record<string, unknown>,
          status: failure ? "failed" : "handled",
          error: failure,
        });
      } catch (e) {
        log.warn("could not persist event", e);
      }
    }
  }

  stats() {
    const since = Date.now() - 60_000;
    return { lastMinute: this.recent.filter((r) => r.at >= since).length, handlers: this.handlers.size };
  }
}

const g = globalThis as typeof globalThis & { __lacBus?: EventBus };
export const bus = (g.__lacBus ??= new EventBus());
