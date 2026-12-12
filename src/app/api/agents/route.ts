import { readJson, route } from "@/core/errors";
import { listAgents, listRuns, saveAgent } from "@/modules/agents/engine";
import { listTools } from "@/modules/tools/registry";

export const dynamic = "force-dynamic";

export const GET = route(async () => ({ agents: await listAgents(), tools: listTools(), runs: await listRuns() }));

export const POST = route(async (req) => ({ agent: await saveAgent(await readJson(req)) }));
