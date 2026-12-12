import { route } from "@/core/errors";
import { deleteDataset, exportDatasetJsonl } from "@/modules/learning/datasets";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (req, { id }) => {
  const split = new URL(req.url).searchParams.get("split") === "validation" ? "validation" : "train";
  const body = await exportDatasetJsonl(id, split);
  return new Response(body, {
    headers: { "content-type": "application/jsonl", "content-disposition": `attachment; filename="dataset-${split}.jsonl"` },
  });
});

export const DELETE = route<{ id: string }>(async (_req, { id }) => {
  await deleteDataset(id);
  return { ok: true };
});
