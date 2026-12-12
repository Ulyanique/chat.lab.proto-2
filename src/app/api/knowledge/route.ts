import { route } from "@/core/errors";
import { knowledgeStats, listDocuments } from "@/modules/knowledge/service";

export const dynamic = "force-dynamic";

export const GET = route(async () => ({ documents: await listDocuments(), stats: await knowledgeStats() }));
