import "./database";
import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { GET } from "@/app/api/health/route";
import { pool } from "@/db";
import { runChat, type ChatRequest } from "@/modules/chat/engine";
import { createConversation, deleteConversation, editUserMessage, getConversationWithMessages } from "@/modules/chat/repository";
import { bus } from "@/modules/events/bus";
import { stopMonitoring } from "@/modules/monitoring/system";
import { stopScheduler } from "@/modules/scheduler/scheduler";

before(async () => {
  const response = await GET();
  assert.equal(response.status, 200, "Run db:push on the test database first");
  // Leave subscriptions in place but keep queued jobs deterministic.
  stopScheduler();
  stopMonitoring();
});

after(() => pool.end());

async function newChat(t: TestContext) {
  const { id } = await createConversation();
  t.after(async () => {
    await deleteConversation(id);
    await pool.query("delete from jobs where payload->>'conversationId' = $1", [id]);
  });
  return id;
}

test("editing preserves the prompt and earlier messages within the same millisecond", async (t) => {
  const id = await newChat(t);
  const other = await newChat(t);
  const { rows: [previous, target, reply, unrelated] } = await pool.query<{ id: string }>(`
    insert into messages (conversation_id, role, content, created_at, meta) values
      ($1, 'assistant', 'earlier', '2026-01-01 12:00:00.123001', '{}'),
      ($1, 'user', 'original', '2026-01-01 12:00:00.123002', '{"skipMemoryExtraction":true}'),
      ($1, 'assistant', 'later', '2026-01-01 12:00:00.123003', '{}'),
      ($2, 'user', 'other chat', '2026-01-01 12:00:00.123004', '{}')
    returning id`, [id, other]);

  await assert.rejects(editUserMessage(id, reply.id, "invalid", false), { status: 404 });
  await assert.rejects(editUserMessage(id, unrelated.id, "invalid", false), { status: 404 });
  const edited = await editUserMessage(id, target.id, "edited", false);
  assert.deepEqual(edited, { id: target.id, content: "edited" });
  const { messages } = await getConversationWithMessages(id);
  assert.deepEqual(messages.map((m) => m.id), [previous.id, target.id]);
  assert.equal(messages[1].meta.edited, true);
  assert.equal(messages[1].meta.skipMemoryExtraction, true);
  assert.equal((await getConversationWithMessages(other)).messages[0].id, unrelated.id);
});

async function exchange(req: ChatRequest) {
  // runChat emits asynchronously. Wait for the core's queue subscription, not a timer.
  const handled = new Promise<void>((resolve) => {
    const off = bus.on("chat.response.generated", ({ conversationId }) => {
      if (conversationId !== req.conversationId) return;
      off();
      resolve();
    });
  });
  let last;
  for await (const event of runChat(req)) last = event;
  assert.equal(last?.type, "done");
  await handled;
}

test("Memory off prevents extraction on send and regeneration, not on the next opted-in turn", { timeout: 10000 }, async (t) => {
  const conversationId = await newChat(t);
  const base = { conversationId, useKnowledge: false };
  const jobs = async () => (await pool.query(`
    select payload->>'userMessageId' as id from jobs
    where type = 'memory.extract' and payload->>'conversationId' = $1`, [conversationId])).rows;

  await exchange({ ...base, mode: "send", content: "Private prompt", useMemory: false });
  await exchange({ ...base, mode: "regenerate", useMemory: true });
  assert.deepEqual(await jobs(), []);
  await exchange({ ...base, mode: "send", content: "Second prompt", useMemory: true });
  const { messages } = await getConversationWithMessages(conversationId);
  assert.deepEqual(messages.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  assert.deepEqual(await jobs(), [{ id: messages[2].id }]);
});
