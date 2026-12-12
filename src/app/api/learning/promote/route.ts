import { readJson, route } from "@/core/errors";
import { promoteModel, rollbackModel } from "@/modules/learning/evaluation";

export const POST = route(async (req) => {
  const b = await readJson<{ runId?: string; rollback?: boolean }>(req);
  if (b.rollback) {
    const s = await rollbackModel();
    return { bindings: s.bindings };
  }
  return promoteModel(String(b.runId));
});
