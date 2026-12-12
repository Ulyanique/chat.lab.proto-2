import { route } from "@/core/errors";
import { buildDataset } from "@/modules/learning/datasets";

export const POST = route(async (req) => {
  const b = (await req.json().catch(() => ({}))) as { name?: string };
  return { dataset: await buildDataset(b.name) };
});
