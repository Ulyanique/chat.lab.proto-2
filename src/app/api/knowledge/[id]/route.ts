import { route } from "@/core/errors";
import { deleteDocument, getDocument, queueIndex } from "@/modules/knowledge/service";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (_req, { id }) => ({ document: await getDocument(id) }));

/** POST = re-index */
export const POST = route<{ id: string }>(async (_req, { id }) => {
  await getDocument(id);
  await queueIndex(id);
  return { queued: true };
});

export const DELETE = route<{ id: string }>(async (_req, { id }) => {
  await deleteDocument(id);
  return { ok: true };
});
