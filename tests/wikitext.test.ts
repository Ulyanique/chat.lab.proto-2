import assert from "node:assert/strict";
import { test } from "node:test";
import corpus from "./fixtures/wikitext-eval-v2.json";
import { normalizeWikitext } from "@/modules/knowledge/wikitext";

test("fixed synthetic Wikitext evaluation keeps the readable content and removes markup", () => {
  const failures: string[] = [];
  let requiredFound = 0;
  let requiredCount = 0;
  let markupLeaks = 0;
  for (const example of corpus) {
    const actual = normalizeWikitext(example.wikitext);
    if (actual !== example.expected) failures.push(`${example.id}: expected ${JSON.stringify(example.expected)}, got ${JSON.stringify(actual)}`);
    for (const phrase of example.required) {
      requiredCount++;
      if (actual.includes(phrase)) requiredFound++;
      else failures.push(`${example.id}: missing required phrase ${JSON.stringify(phrase)}`);
    }
    const leaks = actual.match(/\{\{|\}\}|\[\[|\]\]|<\/?(?:ref|nowiki|gallery)\b/gi) ?? [];
    markupLeaks += leaks.length;
    if (leaks.length) failures.push(`${example.id}: ${leaks.length} Wikitext/HTML markup leak(s)`);
  }
  assert.deepEqual(failures, []);
  assert.equal(requiredFound / requiredCount, 1);
  assert.equal(markupLeaks, 0);
});

test("nowiki content stays literal instead of being reinterpreted as links or templates", () => {
  const actual = normalizeWikitext("Visible <nowiki>[[literal target]] {{literal template}} &amp;</nowiki> text.");
  assert.equal(actual, "Visible [[literal target]] {{literal template}} &amp; text.");
});

test("nested unknown templates are discarded without hiding following prose", () => {
  const actual = normalizeWikitext("Before {{outer|keep {{inner|hidden}} end}} after [[東京]].");
  assert.equal(actual, "Before after 東京.");
  assert.doesNotMatch(actual, /\\{\\{|\\}\\}|\\[\\[|\\]\\]/);
});

test("an unterminated template fails closed without leaking markup", () => {
  const actual = normalizeWikitext("Visible lead. {{broken|untrusted trailing text");
  assert.equal(actual, "Visible lead.");
  assert.doesNotMatch(actual, /\\{\\{|\\}\\}/);
});
