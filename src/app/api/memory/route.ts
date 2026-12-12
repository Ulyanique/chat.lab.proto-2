import { readJson, route, AppError } from "@/core/errors";
import { MEMORY_TYPES, listMemory, memoryStats, saveMemory, type MemoryType } from "@/modules/memory/service";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const u = new URL(req.url);
  const [records, stats] = await Promise.all([
    listMemory({ type: u.searchParams.get("type") ?? undefined, q: u.searchParams.get("q") ?? undefined, status: u.searchParams.get("status") ?? undefined }),
    memoryStats(),
  ]);
  return { records, stats };
});

/** Manual creation (user-authored memory always bypasses the auto-extraction policy). */
export const POST = route(async (req) => {
  const b = await readJson<{ type?: string; content?: string; pinned?: boolean; importance?: number }>(req);
  if (!b.content?.trim()) throw new AppError("content is required");
  const type = (MEMORY_TYPES.includes(b.type as MemoryType) ? b.type : "semantic") as MemoryType;
  const rec = await saveMemory(
    { type, content: b.content, pinned: b.pinned, importance: b.importance ?? 0.8, confidence: 1, tags: ["manual"] },
    { force: true },
  );
  return { record: rec, duplicate: rec === null };
});
