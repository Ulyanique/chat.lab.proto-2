import "./database";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { GET } from "@/app/api/health/route";
import { pool } from "@/db";
import { stopMonitoring } from "@/modules/monitoring/system";
import { stopScheduler } from "@/modules/scheduler/scheduler";
import { importWikipediaDump } from "@/modules/knowledge/wikipedia-dump";
import { indexDocument } from "@/modules/knowledge/service";

before(async () => {
  const response = await GET();
  assert.equal(response.status, 200, "Run db:push on the test database first");
  stopScheduler();
  stopMonitoring();
});

after(() => pool.end());

test("dump imports checkpoint atomically, resume without duplicates, and retain revision/license metadata", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wiki-dump-"));
  const file = path.join(dir, "sample.xml");
  const dumpId = `test-${randomUUID()}`;
  t.after(async () => {
    await pool.query("delete from jobs where payload->>'importId' in (select id::text from knowledge_imports where dump_id = $1)", [dumpId]);
    await pool.query("delete from knowledge_imports where dump_id = $1", [dumpId]);
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(file, `<?xml version="1.0"?><mediawiki>
    <page><title>First Page</title><ns>0</ns><id>1</id><revision><id>101</id><timestamp>2026-12-01T00:00:00Z</timestamp><text>Points to [[Second Page|second page]].</text></revision></page>
    <page><title>Talk:First Page</title><ns>1</ns><id>2</id><revision><id>102</id><timestamp>2026-12-01T00:00:01Z</timestamp><text>talk namespace</text></revision></page>
    <page><title>Second Page</title><ns>0</ns><id>3</id><revision><id>103</id><timestamp>2026-12-01T00:00:02Z</timestamp><text>Second article.</text></revision></page>
  </mediawiki>`);
  const options = {
    file,
    dumpId,
    language: "en",
    license: "Test CC BY-SA",
    attribution: "Test source attribution",
    batchSize: 1,
  };

  const first = await importWikipediaDump({ ...options, maxPages: 1 });
  assert.equal(first.status, "paused");
  assert.equal(first.imported, 1);
  assert.equal(first.skipped, 0);
  assert.equal(first.sha256, null);
  await assert.rejects(
    importWikipediaDump({ ...options, attribution: "Different source attribution" }),
    /provenance/,
  );

  const resumed = await importWikipediaDump(options);
  assert.equal(resumed.status, "completed");
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.imported, 2);
  assert.equal(resumed.skipped, 1);
  assert.match(resumed.sha256 ?? "", /^[\da-f]{64}$/);

  const documents = await pool.query(`select id, title, revision_id, revision_timestamp, source_page_id, source_url, license, attribution, content, raw_content
    from documents where source_import_id = (select id from knowledge_imports where dump_id = $1) order by source_page_id`, [dumpId]);
  assert.equal(documents.rowCount, 2);
  assert.deepEqual(documents.rows.map((row) => row.revision_id), ["101", "103"]);
  assert.equal(documents.rows[0].revision_timestamp, "2026-12-01T00:00:00Z");
  assert.equal(documents.rows[0].source_url, "https://en.wikipedia.org/wiki/First_Page");
  assert.equal(documents.rows[0].license, "Test CC BY-SA");
  assert.equal(documents.rows[0].attribution, "Test source attribution");
  assert.equal(documents.rows[0].content, "Points to second page.");
  assert.equal(documents.rows[0].raw_content, "Points to [[Second Page|second page]].");

  const relations = await pool.query(`select subject, object, evidence from knowledge_relations where document_id = $1`, [documents.rows[0].id]);
  assert.deepEqual(relations.rows, [{ subject: "First Page", object: "Second Page", evidence: "second page" }]);
  const jobs = await pool.query(`select count(*)::int as count from jobs where type = 'knowledge.index.batch' and payload->>'importId' = (select id::text from knowledge_imports where dump_id = $1)`, [dumpId]);
  assert.equal(jobs.rows[0].count, 2);
  const indexed = await indexDocument(documents.rows[0].id);
  assert.ok((indexed as { chunks: number }).chunks >= 1);
  const indexedChunks = await pool.query("select content from chunks where document_id = $1", [documents.rows[0].id]);
  assert.ok(indexedChunks.rows.every((row) => !row.content.includes("[[") && !row.content.includes("{{") && !row.content.includes("}}")));

  // Simulate a document created by the previous release, where raw wikitext lived in `content`.
  await pool.query("update documents set content = $1, raw_content = null, status = 'indexed', chunk_count = 1 where id = $2", ["Second [[Mira Province]].", documents.rows[1].id]);
  await pool.query("insert into chunks (document_id, idx, content, embedding) values ($1, 0, $2, '[]'::jsonb)", [documents.rows[1].id, "Second [[Mira Province]]."]);
  const completedAgain = await importWikipediaDump(options);
  assert.equal(completedAgain.status, "completed");
  assert.equal(completedAgain.imported, 2);
  assert.equal(completedAgain.normalized, 1);
  const upgraded = await pool.query("select content, raw_content, status from documents where id = $1", [documents.rows[1].id]);
  assert.deepEqual(upgraded.rows[0], { content: "Second Mira Province.", raw_content: "Second [[Mira Province]].", status: "pending" });
  const oldChunks = await pool.query("select count(*)::int as count from chunks where document_id = $1", [documents.rows[1].id]);
  assert.equal(oldChunks.rows[0].count, 0);
  const noUpgradeRepeat = await importWikipediaDump(options);
  assert.equal(noUpgradeRepeat.normalized, 0);
  const importCount = await pool.query("select count(*)::int as count from knowledge_imports where dump_id = $1", [dumpId]);
  assert.equal(importCount.rows[0].count, 1);
});
