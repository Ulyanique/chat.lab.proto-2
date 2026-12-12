import { readJson, route } from "@/core/errors";
import { rollbackBindings, setBindings } from "@/modules/models/manager";
import type { ModelTask } from "@/modules/models/types";

export const POST = route(async (req) => {
  const b = await readJson<{ bindings?: Partial<Record<ModelTask, string>>; rollback?: boolean }>(req);
  const s = b.rollback ? await rollbackBindings() : await setBindings(b.bindings ?? {});
  return { bindings: s.bindings };
});
