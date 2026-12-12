import { route } from "@/core/errors";
import { searchKnowledgeGraph } from "@/modules/knowledge/service";

export const dynamic = "force-dynamic";

/** Returns direct article-to-article references with their source and anchor text. */
export const GET = route(async (req) => {
  const url = new URL(req.url);
  const entity = url.searchParams.get("entity") ?? "";
  if (!entity.trim()) return { edges: [] };
  const edges = await searchKnowledgeGraph(entity, Number(url.searchParams.get("limit")) || 50);
  return { entity: entity.trim(), edges };
});
