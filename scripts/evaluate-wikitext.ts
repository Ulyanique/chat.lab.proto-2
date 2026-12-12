import corpus from "../tests/fixtures/wikitext-eval-v1.json";
import { normalizeWikitext } from "@/modules/knowledge/wikitext";

const cases = corpus.map((example) => {
  const actual = normalizeWikitext(example.wikitext);
  const required = example.required.map((phrase) => ({ phrase, found: actual.includes(phrase) }));
  const markupLeaks = actual.match(/\{\{|\}\}|\[\[|\]\]|<\/?(?:ref|nowiki|gallery)\b/gi) ?? [];
  return {
    id: example.id,
    exact: actual === example.expected,
    actual,
    required,
    markupLeaks: markupLeaks.length,
  };
});
const requiredCount = cases.reduce((sum, example) => sum + example.required.length, 0);
const requiredFound = cases.reduce((sum, example) => sum + example.required.filter((item) => item.found).length, 0);
const result = {
  dataset: "synthetic-wikitext-eval-v1",
  examples: cases.length,
  exactMatches: cases.filter((example) => example.exact).length,
  exactMatchRate: cases.filter((example) => example.exact).length / cases.length,
  requiredPhraseRecall: requiredFound / requiredCount,
  markupLeaks: cases.reduce((sum, example) => sum + example.markupLeaks, 0),
  cases,
};
console.log(JSON.stringify(result, null, 2));
if (result.exactMatches !== result.examples || result.requiredPhraseRecall !== 1 || result.markupLeaks !== 0) process.exitCode = 1;
