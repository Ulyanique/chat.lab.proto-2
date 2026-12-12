import { readJson, route } from "@/core/errors";
import { getSettings, updateSettings } from "@/core/config";

export const dynamic = "force-dynamic";

export const GET = route(async () => getSettings());

export const PUT = route(async (req) => {
  const patch = await readJson(req);
  // bindings are managed through /api/models/bindings (history + rollback); not patchable here
  delete (patch as Record<string, unknown>).bindings;
  delete (patch as Record<string, unknown>).bindingHistory;
  return updateSettings(patch);
});
