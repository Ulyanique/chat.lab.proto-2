import { readJson, route } from "@/core/errors";
import { getSettings } from "@/core/config";
import { addCustomModel, allProviderStatus, listModels, removeCustomModel } from "@/modules/models/manager";
import { MODEL_TASKS } from "@/modules/models/types";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const [models, providers, s] = await Promise.all([listModels(), allProviderStatus(), getSettings()]);
  return { models, providers, bindings: s.bindings, tasks: MODEL_TASKS, generation: s.generation, canRollback: s.bindingHistory.length > 0 };
});

export const POST = route(async (req) => {
  const b = await readJson<{ provider: string; name: string; kind?: string; contextWindow?: number }>(req);
  return { id: await addCustomModel(b) };
});

export const DELETE = route(async (req) => {
  const { id } = await readJson<{ id: string }>(req);
  await removeCustomModel(id);
  return { ok: true };
});
