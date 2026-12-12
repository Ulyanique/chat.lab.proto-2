import { route } from "@/core/errors";
import { searchKnowledge } from "@/modules/knowledge/service";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const u = new URL(req.url);
  const hits = await searchKnowledge(u.searchParams.get("q") ?? "", Math.min(Number(u.searchParams.get("limit")) || 8, 20), 0.1);
  return { hits: hits.map((h) => ({ ...h, score: Math.round(h.score * 100) / 100 })) };
});
