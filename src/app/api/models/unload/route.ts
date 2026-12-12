import { readJson, route } from "@/core/errors";
import { unloadModel } from "@/modules/models/manager";

export const POST = route(async (req) => {
  const { id } = await readJson<{ id: string }>(req);
  await unloadModel(id);
  return { ok: true };
});
