import { readJson, route } from "@/core/errors";
import { loadModel } from "@/modules/models/manager";

export const POST = route(async (req) => {
  const { id } = await readJson<{ id: string }>(req);
  await loadModel(id);
  return { ok: true };
});
