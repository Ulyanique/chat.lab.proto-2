import { AppError, readJson, route } from "@/core/errors";
import { getSettings } from "@/core/config";
import { runEvaluation } from "@/modules/learning/evaluation";

export const maxDuration = 600;

export const POST = route(async (req) => {
  const b = (await readJson<{ modelId?: string }>(req).catch(() => ({}) as { modelId?: string }));
  const modelId = b.modelId ?? (await getSettings()).bindings.chat;
  if (!modelId.includes(":")) throw new AppError("Invalid model id");
  return { run: await runEvaluation(modelId) };
});
