import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { extractWikitextLinks, readMediaWikiDump } from "@/modules/knowledge/mediawiki";

test("streaming MediaWiki XML preserves Unicode and revision/page identity", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wiki-xml-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "sample.xml");
  const padding = "x".repeat(65_520);
  const xml = `<?xml version="1.0" encoding="UTF-8"?><mediawiki>
    <page><title>Example</title><ns>0</ns><id>10</id><revision><id>101</id><timestamp>2026-12-01T00:00:00Z</timestamp><contributor><id>999</id></contributor><text>${padding}🌱 &amp; [[Second_Page|second page]]</text></revision></page>
    <page><title>Talk:Example</title><ns>1</ns><id>11</id><revision><id>102</id><timestamp>2026-12-01T00:00:01Z</timestamp><text>not indexed</text></revision></page>
  </mediawiki>`;
  await writeFile(file, xml);
  const pages = [];
  for await (const page of readMediaWikiDump(file)) pages.push(page);
  assert.equal(pages.length, 2);
  assert.deepEqual(
    { pageId: pages[0].pageId, revisionId: pages[0].revisionId, revisionTimestamp: pages[0].revisionTimestamp, title: pages[0].title },
    { pageId: "10", revisionId: "101", revisionTimestamp: "2026-12-01T00:00:00Z", title: "Example" },
  );
  assert.ok(pages[0].text.includes("🌱 & [[Second_Page|second page]]"));
  assert.equal(pages[1].namespace, "1");
  assert.equal(pages[1].text, "");
  assert.deepEqual(extractWikitextLinks(pages[0].text, "Example"), [{ title: "Second Page", evidence: "second page" }]);
});
