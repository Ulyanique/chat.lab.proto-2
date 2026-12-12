import "./database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { GET } from "@/app/api/health/route";

test("a reachable database without the app tables is not ready", async (t) => {
  // Hide the app schema for this test process without changing or dropping any tables.
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set("options", "-c search_path=pg_catalog");
  process.env.DATABASE_URL = url.toString();
  const { pool } = await import("@/db");
  t.after(() => pool.end());
  await pool.query("select 1");

  const response = await GET();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false });
});
