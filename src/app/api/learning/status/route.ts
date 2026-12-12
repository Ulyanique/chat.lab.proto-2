import { route } from "@/core/errors";
import { learningStatus } from "@/modules/learning/feedback";
import { listTrainingRuns } from "@/modules/learning/training";
import { getSettings } from "@/core/config";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const [status, training, s] = await Promise.all([learningStatus(), listTrainingRuns(), getSettings()]);
  return { ...status, training, workingModel: s.bindings.chat, canRollback: s.bindingHistory.length > 0 };
});
