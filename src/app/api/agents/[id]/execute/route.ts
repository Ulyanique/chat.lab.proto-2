import { readJson, route } from "@/core/errors";
import { getAgent } from "@/modules/agents/engine";

export const maxDuration = 300;

export const POST = route<{ id: string }>(async (req, { id }) => {
  const b = await readJson<{ input?: string }>(req);
  const agent = await getAgent(id);
  return agent.execute({ input: b.input ?? "" });
});
