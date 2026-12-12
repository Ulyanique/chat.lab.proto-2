import { readJson, route } from "@/core/errors";
import { deleteConversation, getConversationWithMessages, renameConversation } from "@/modules/chat/repository";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (_req, { id }) => getConversationWithMessages(id));

export const PATCH = route<{ id: string }>(async (req, { id }) => {
  const body = await readJson<{ title?: string }>(req);
  return { conversation: await renameConversation(id, body.title ?? "") };
});

export const DELETE = route<{ id: string }>(async (_req, { id }) => {
  await deleteConversation(id);
  return { ok: true };
});
