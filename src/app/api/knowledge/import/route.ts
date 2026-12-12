import { AppError, route } from "@/core/errors";
import { importDocument } from "@/modules/knowledge/service";

export const maxDuration = 120;

/** Accepts multipart/form-data (files) or JSON { title, text }. Indexing runs in the background worker. */
export const POST = route(async (req) => {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const form = await req.formData();
    const files = form.getAll("files").filter((f): f is File => typeof f !== "string");
    if (!files.length) throw new AppError("No files provided");
    const out: { id?: string; title: string; relationCount?: number; error?: string }[] = [];
    for (const f of files) {
      try {
        const doc = await importDocument({ filename: f.name, mime: f.type, buffer: Buffer.from(await f.arrayBuffer()) });
        out.push({ id: doc.id, title: doc.title, relationCount: doc.relationCount });
      } catch (e) {
        out.push({ title: f.name, error: e instanceof Error ? e.message : "failed" });
      }
    }
    return { imported: out };
  }
  const b = (await req.json().catch(() => ({}))) as { title?: string; text?: string };
  if (!b.text?.trim()) throw new AppError("text is required");
  const doc = await importDocument({ title: b.title || "Note", text: b.text, mime: "text/plain" });
  return { imported: [{ id: doc.id, title: doc.title }] };
});
