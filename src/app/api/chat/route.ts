import { readJson, route } from "@/core/errors";
import { createConversation, listConversations } from "@/modules/chat/repository";

export const dynamic = "force-dynamic";

export const GET = route(async () => ({ conversations: await listConversations() }));

export const POST = route(async (req) => {
  const body = await readJson<{ title?: string; agentId?: string }>(req).catch(() => ({}) as { title?: string; agentId?: string });
  return { conversation: await createConversation(body.title || "New chat", body.agentId) };
});
