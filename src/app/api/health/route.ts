import { db } from "@/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await db.execute(sql`select 1`);
    // Boot the core runtime (scheduler, workers, monitoring) as soon as the server is probed.
    const { ensureRuntime } = await import("@/core/runtime");
    await ensureRuntime().catch(() => undefined);
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 500 });
  }
}
