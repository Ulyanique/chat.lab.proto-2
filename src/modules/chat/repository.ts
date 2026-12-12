import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { conversations, feedback, messages } from "@/db/schema";
import { notFound } from "@/core/errors";
import { bus } from "@/modules/events/bus";

export async function listConversations() {
  return db.select().from(conversations).orderBy(desc(conversations.updatedAt)).limit(200);
}

export async function createConversation(title = "New chat", agentId?: string | null) {
  const [c] = await db.insert(conversations).values({ title, agentId: agentId ?? null }).returning();
  void bus.emit("chat.created", { conversationId: c.id });
  return c;
}

export async function getConversation(id: string) {
  const [c] = await db.select().from(conversations).where(eq(conversations.id, id));
  if (!c) throw notFound("Conversation");
  return c;
}

export async function getConversationWithMessages(id: string) {
  const conversation = await getConversation(id);
  const rows = await db
    .select({
      id: messages.id,
      role: messages.role,
      content: messages.content,
      meta: messages.meta,
      createdAt: messages.createdAt,
      rating: feedback.rating,
      correction: feedback.correction,
    })
    .from(messages)
    .leftJoin(feedback, eq(feedback.messageId, messages.id))
    .where(eq(messages.conversationId, id))
    .orderBy(asc(messages.createdAt));
  return { conversation, messages: rows };
}

/** Replace a prompt and discard only the continuation of this conversation. */
export async function editUserMessage(conversationId: string, id: string, content: string, skipMemoryExtraction: boolean) {
  return db.transaction(async (tx) => {
    const target = and(eq(messages.id, id), eq(messages.conversationId, conversationId), eq(messages.role, "user"));
    const [row] = await tx.select({ meta: messages.meta }).from(messages).where(target).for("update");
    if (!row) throw notFound("Message");

    // Compare in PostgreSQL: a JS Date loses microseconds and can put the target itself past the cutoff.
    const cutoff = tx.select({ createdAt: messages.createdAt }).from(messages).where(target);
    await tx.delete(messages).where(and(eq(messages.conversationId, conversationId), gt(messages.createdAt, cutoff)));
    const [updated] = await tx
      .update(messages)
      .set({ content, meta: { ...row.meta, edited: true, skipMemoryExtraction: skipMemoryExtraction || !!row.meta.skipMemoryExtraction } })
      .where(target)
      .returning({ id: messages.id, content: messages.content });
    return updated;
  });
}

export async function renameConversation(id: string, title: string) {
  const t = title.trim().slice(0, 120);
  const [c] = await db
    .update(conversations)
    .set({ title: t || "New chat", updatedAt: new Date() })
    .where(eq(conversations.id, id))
    .returning();
  if (!c) throw notFound("Conversation");
  return c;
}

export async function deleteConversation(id: string) {
  const r = await db.delete(conversations).where(eq(conversations.id, id)).returning({ id: conversations.id });
  if (!r.length) throw notFound("Conversation");
}

export async function chatStats() {
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(conversations);
  const [m] = await db.select({ n: sql<number>`count(*)::int` }).from(messages);
  return { conversations: c.n, messages: m.n };
}
