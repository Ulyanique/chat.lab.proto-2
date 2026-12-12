import { readJson, route } from "@/core/errors";
import { deleteMemory, updateMemory } from "@/modules/memory/service";

export const PATCH = route<{ id: string }>(async (req, { id }) => ({ record: await updateMemory(id, await readJson(req)) }));

export const DELETE = route<{ id: string }>(async (_req, { id }) => {
  await deleteMemory(id);
  return { ok: true };
});
