import assert from "node:assert/strict";
import { test } from "node:test";
import { extractWikipediaArticle } from "@/modules/knowledge/wikipedia";

const page = `<!doctype html>
<link href="https://en.wikipedia.org/wiki/Los_Angeles" rel="canonical">
<h1 id="firstHeading">Los Angeles</h1>
<a href="/wiki/Navigation">navigation, outside article</a>
<div id="mw-content-text" class="mw-body-content"><div class="mw-parser-output">
<a rel="mw:WikiLink" href="/wiki/California" title="California">California</a>
<a rel="mw:WikiLink" href="/wiki/United_States" title="United States">the United States</a>
<a rel="mw:WikiLink" href="/wiki/Category:Cities">category</a>
<a rel="mw:WikiLink" href="https://example.com/wiki/Other">external link</a>
<a href="/wiki/No_relation">unmarked article link in body</a>
<a rel="mw:WikiLink" href="/wiki/California#history" title="California">California</a>
</div></div><div id="catlinks"></div>`;

test("Wikipedia HTML yields deduplicated, same-site article links and anchor evidence", () => {
  const article = extractWikipediaArticle(page);
  assert.deepEqual(article, {
    title: "Los Angeles",
    sourceUrl: "https://en.wikipedia.org/wiki/Los_Angeles",
    links: [
      { title: "California", evidence: "California" },
      { title: "United States", evidence: "the United States" },
      { title: "No relation", evidence: "unmarked article link in body" },
    ],
  });
});

test("rejects non-Wikipedia or insecure source URLs", () => {
  assert.equal(extractWikipediaArticle(page.replace("https://en.wikipedia.org/wiki/Los_Angeles", "http://en.wikipedia.org/wiki/Los_Angeles")), null);
  assert.equal(extractWikipediaArticle(page.replace("en.wikipedia.org", "wikipedia.org.attacker.test")), null);
});
