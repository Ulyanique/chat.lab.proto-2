import { readJson, route } from "@/core/errors";
import { deleteAgent, saveAgent } from "@/modules/agents/engine";

export const PATCH = route<{ id: string }>(async (req, { id }) => ({ agent: await saveAgent(await readJson(req), id) }));

export const DELETE = route<{ id: string }>(async (_req, { id }) => {
  await deleteAgent(id);
  return { ok: true };
});
