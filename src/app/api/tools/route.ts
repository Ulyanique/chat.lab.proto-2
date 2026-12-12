import { desc } from "drizzle-orm";
import { db } from "@/db";
import { auditLog } from "@/db/schema";
import { readJson, route } from "@/core/errors";
import { WORKSPACE, executeTool, listTools } from "@/modules/tools/registry";

export const dynamic = "force-dynamic";

export const GET = route(async () => ({
  tools: listTools(),
  workspace: WORKSPACE,
  audit: await db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(25),
}));

/** Manual tool execution by the user (audited as actor "user"). */
export const POST = route(async (req) => {
  const b = await readJson<{ id: string; input?: Record<string, unknown> }>(req);
  return executeTool(b.id, b.input ?? {}, { actor: "user" });
});
