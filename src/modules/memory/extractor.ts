import { generateText, resolveModel } from "@/modules/models/manager";
import type { MemoryCandidate, MemoryType } from "./service";

/** Rule-based fact extractor (works without any LLM, RU + EN). */

const clean = (s: string) => s.trim().replace(/[.!?;,\s]+$/g, "");
const W = "[\\p{L}\\p{N}\\- ]";

interface Rule {
  re: RegExp;
  type: MemoryType;
  key?: string;
  importance: number;
  build: (m: RegExpMatchArray) => string;
}

const RULES: Rule[] = [
  { re: new RegExp(`меня зовут (${W}{2,30})`, "iu"), type: "profile", key: "name", importance: 0.9, build: (m) => `Имя пользователя: ${clean(m[1])}` },
  { re: new RegExp(`\\bmy name is (${W}{2,30})`, "iu"), type: "profile", key: "name", importance: 0.9, build: (m) => `User's name: ${clean(m[1])}` },
  { re: new RegExp(`(?:я живу|живу) в (${W}{2,40})`, "iu"), type: "profile", key: "location", importance: 0.7, build: (m) => `Пользователь живёт в ${clean(m[1])}` },
  { re: new RegExp(`\\bi live in (${W}{2,40})`, "iu"), type: "profile", key: "location", importance: 0.7, build: (m) => `User lives in ${clean(m[1])}` },
  { re: new RegExp(`(?:я работаю|работаю) (${W}{3,60})`, "iu"), type: "profile", key: "work", importance: 0.7, build: (m) => `Пользователь работает ${clean(m[1])}` },
  { re: new RegExp(`\\bi work (?:as|at|on|for) (${W}{3,60})`, "iu"), type: "profile", key: "work", importance: 0.7, build: (m) => `User works ${clean(m[1])}` },
  { re: new RegExp(`(?:я люблю|мне нравится|мне нравятся|предпочитаю) (${W}{3,80})`, "iu"), type: "profile", importance: 0.6, build: (m) => `Пользователю нравится: ${clean(m[1])}` },
  { re: new RegExp(`\\bi (?:like|love|prefer|enjoy) (${W}{3,80})`, "iu"), type: "profile", importance: 0.6, build: (m) => `User likes: ${clean(m[1])}` },
  { re: new RegExp(`(?:не люблю|терпеть не могу|не нравится) (${W}{3,80})`, "iu"), type: "profile", importance: 0.6, build: (m) => `Пользователю не нравится: ${clean(m[1])}` },
  { re: new RegExp(`\\bi (?:hate|dislike|can't stand) (${W}{3,80})`, "iu"), type: "profile", importance: 0.6, build: (m) => `User dislikes: ${clean(m[1])}` },
  { re: new RegExp(`(?:отвечай|пиши|объясняй) (${W}{3,80})`, "iu"), type: "procedural", importance: 0.7, build: (m) => `Стиль ответа: ${clean(m[0])}` },
  { re: new RegExp(`\\b(?:answer|respond|reply|write|explain) (?:in|with|using|more|less|briefly|concisely|shortly)(${W}{0,60})`, "iu"), type: "procedural", importance: 0.7, build: (m) => `Response style: ${clean(m[0])}` },
  { re: new RegExp(`\\balways (${W}{4,80})`, "iu"), type: "procedural", importance: 0.6, build: (m) => `Rule: always ${clean(m[1])}` },
  { re: new RegExp(`(?:всегда) (${W}{4,80})`, "iu"), type: "procedural", importance: 0.6, build: (m) => `Правило: всегда ${clean(m[1])}` },
];

const EXPLICIT = /^\s*(?:запомни|запомните|remember)\s*[,:]?\s*(?:that\s+|что\s+)?(.{4,400})/iu;

export function extractFacts(text: string): MemoryCandidate[] {
  const out: MemoryCandidate[] = [];
  const sentences = text.split(/(?<=[.!?\n])\s+/).filter((s) => s.trim().length > 3);
  for (const sentence of sentences) {
    const ex = sentence.match(EXPLICIT);
    if (ex) {
      const fact = clean(ex[1]);
      // An explicit request that also matches a known pattern keeps the structured form (slot key etc.).
      const rule = RULES.find((r) => r.re.test(fact));
      if (rule) {
        const m = fact.match(rule.re)!;
        out.push({ type: rule.type, content: rule.build(m), key: rule.key, importance: Math.max(rule.importance, 0.9), confidence: 0.95, tags: ["explicit"] });
        continue;
      }
      const personal = /^(?:я|мой|моя|моё|мои|my|i)\b/iu.test(fact);
      out.push({
        type: personal ? "profile" : "semantic",
        content: fact,
        importance: 0.9,
        confidence: 0.95,
        tags: ["explicit"],
      });
      continue;
    }
    for (const r of RULES) {
      const m = sentence.match(r.re);
      if (m) {
        out.push({
          type: r.type,
          content: r.build(m),
          key: r.key,
          importance: r.importance,
          confidence: 0.75,
          tags: ["auto"],
        });
        break;
      }
    }
  }
  return out;
}

/** Optional LLM pass; used only when a real model is bound to the "extraction" task. */
export async function llmExtract(text: string): Promise<MemoryCandidate[]> {
  const m = await resolveModel("extraction");
  if (m.provider === "builtin") return [];
  try {
    const { text: raw } = await generateText(
      "extraction",
      [
        {
          role: "system",
          content:
            'Extract durable facts about the user from the message. Reply ONLY with a JSON array of {"type":"profile|semantic|procedural","content":string,"importance":0..1}. Return [] if nothing is worth remembering.',
        },
        { role: "user", content: text.slice(0, 2000) },
      ],
      { maxTokens: 400 },
    );
    const json = raw.match(/\[[\s\S]*\]/)?.[0];
    if (!json) return [];
    const arr = JSON.parse(json) as { type: string; content: string; importance?: number }[];
    return arr
      .filter((x) => x && typeof x.content === "string" && ["profile", "semantic", "procedural"].includes(x.type))
      .slice(0, 5)
      .map((x) => ({
        type: x.type as MemoryType,
        content: x.content,
        importance: Math.min(1, Math.max(0, x.importance ?? 0.5)),
        confidence: 0.6,
        tags: ["llm"],
      }));
  } catch {
    return [];
  }
}
