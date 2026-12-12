import "./database";
import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { GET } from "@/app/api/health/route";
import { pool } from "@/db";
import { bus } from "@/modules/events/bus";
import { stopMonitoring } from "@/modules/monitoring/system";
import { stopScheduler } from "@/modules/scheduler/scheduler";
import { deleteDocument, importDocument, searchKnowledgeGraph } from "@/modules/knowledge/service";

before(async () => {
  const response = await GET();
  assert.equal(response.status, 200, "Run db:push on the test database first");
  stopScheduler();
  stopMonitoring();
});

after(() => pool.end());

test("Wikipedia page links are stored with evidence and source provenance", async (t: TestContext) => {
  const html = `<link rel="canonical" href="https://en.wikipedia.org/wiki/Test_Article">
    <div><a rel="mw:WikiLink" href="/wiki/Linked_Concept" title="Linked Concept">linked concept</a></div>`;
  const emitted = new Promise<string>((resolve) => {
    const off = bus.on("knowledge.document.imported", ({ documentId }) => {
      off();
      resolve(documentId);
    });
  });
  const doc = await importDocument({ filename: "saved-wikipedia.html", mime: "text/html", buffer: Buffer.from(html) });
  t.after(async () => {
    await deleteDocument(doc.id);
    await pool.query("delete from jobs where payload->>'documentId' = $1", [doc.id]);
  });
  assert.equal(await emitted, doc.id);
  assert.equal(doc.title, "Test Article");
  assert.equal(doc.relationCount, 1);
  const [edge] = await searchKnowledgeGraph("linked concept");
  assert.deepEqual(
    { subject: edge.subject, predicate: edge.predicate, object: edge.object, evidence: edge.evidence, sourceUrl: edge.sourceUrl },
    {
      subject: "Test Article",
      predicate: "links_to",
      object: "Linked Concept",
      evidence: "linked concept",
      sourceUrl: "https://en.wikipedia.org/wiki/Test_Article",
    },
  );
});
