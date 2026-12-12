import { readJson, route } from "@/core/errors";
import { searchMemory } from "@/modules/memory/service";

export const POST = route(async (req) => {
  const b = await readJson<{ query: string; limit?: number }>(req);
  return { hits: await searchMemory(b.query ?? "", Math.min(b.limit ?? 8, 25), { minScore: 0.1 }) };
});
