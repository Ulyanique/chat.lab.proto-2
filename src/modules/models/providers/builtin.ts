import type {
  GenerationChunk,
  GenerationRequest,
  ModelInfo,
  ModelProvider,
  ProviderStatus,
} from "../types";

/**
 * Built-in provider. It needs no external runtime, so the platform is usable
 * out of the box. It is NOT a language model: "fallback" is an extractive
 * responder that quotes memory and knowledge-base context, and "hash-embed"
 * is a deterministic feature-hashing embedder used for local vector search.
 */

export const HASH_DIM = 256;

import { tokenize } from "@/lib/text";

function hash(str: string, seed = 0): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function hashEmbed(text: string): number[] {
  const v = new Array<number>(HASH_DIM).fill(0);
  const toks = tokenize(text);
  const feats: string[] = [...toks];
  for (const t of toks) {
    // character trigrams make the embedding robust to word forms (important for Russian)
    const padded = `^${t}$`;
    for (let i = 0; i + 3 <= padded.length; i++) feats.push("#" + padded.slice(i, i + 3));
  }
  for (const f of feats) {
    const h = hash(f);
    v[h % HASH_DIM] += (hash(f, 7) & 1) === 0 ? 1 : -1;
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      resolve();
    });
  });

function compose(req: GenerationRequest): string {
  const last = [...req.messages].reverse().find((m) => m.role === "user")?.content ?? "";
  const ru = /[а-яё]/i.test(last);
  const hints = req.hints ?? { memory: [], knowledge: [] };
  const parts: string[] = [];

  if (hints.knowledge.length) {
    parts.push(ru ? "**Из базы знаний:**" : "**From the knowledge base:**");
    for (const k of hints.knowledge.slice(0, 3)) {
      const snippet = k.text.replace(/\s+/g, " ").slice(0, 420);
      parts.push(`> ${snippet}${k.text.length > 420 ? "…" : ""}\n> — *${k.title}*`);
    }
  }
  if (hints.memory.length) {
    parts.push(ru ? "**Из памяти:**" : "**From memory:**");
    for (const m of hints.memory.slice(0, 5)) parts.push(`- ${m}`);
  }
  if (hints.tools?.length) {
    parts.push(ru ? "**Результаты инструментов:**" : "**Tool results:**");
    for (const t of hints.tools) parts.push(`- \`${t.name}\`: ${t.text.replace(/\s+/g, " ").slice(0, 300)}`);
  }
  if (!parts.length) {
    parts.push(
      ru
        ? "Сейчас подключён только встроенный режим без языковой модели, поэтому я не могу сгенерировать содержательный ответ на этот запрос и не нашёл подходящих записей в памяти или базе знаний."
        : "Only the built-in mode (no language model) is connected, so I can't generate a real answer to this and found nothing relevant in memory or the knowledge base.",
    );
    parts.push(
      ru
        ? "Подключите локальную модель: запустите Ollama (`ollama pull llama3.2:3b`), затем откройте **Models**, выберите модель и назначьте её на задачу *Chat*."
        : "Connect a local model: start Ollama (`ollama pull llama3.2:3b`), then open **Models**, pick a model and assign it to the *Chat* task.",
    );
  } else {
    parts.push(
      ru
        ? "_Встроенный режим: показаны найденные фрагменты без генерации. Для полноценных ответов назначьте локальную LLM в разделе Models._"
        : "_Built-in mode: showing retrieved context without generation. Assign a local LLM in Models for full answers._",
    );
  }
  return parts.join("\n\n");
}

export class BuiltinProvider implements ModelProvider {
  id = "builtin";
  label = "Built-in";

  async initialize() {}

  async listModels(): Promise<ModelInfo[]> {
    return [
      { id: "builtin:fallback", provider: "builtin", name: "fallback", kind: "chat", contextWindow: 4096, loaded: true, family: "extractive" },
      { id: "builtin:hash-embed", provider: "builtin", name: "hash-embed", kind: "embedding", contextWindow: 512, loaded: true, family: "feature-hashing" },
    ];
  }

  async loadModel() {}
  async unloadModel() {}

  async *generate(req: GenerationRequest): AsyncIterable<GenerationChunk> {
    const text = compose(req);
    const words = text.split(/(\s+)/);
    let n = 0;
    for (const w of words) {
      if (req.signal?.aborted) return;
      yield { text: w };
      if (w.trim()) n++;
      if (n % 3 === 0 && w.trim()) await sleep(12, req.signal);
    }
    yield { done: true, tokens: n };
  }

  async embed(_model: string, texts: string[]) {
    return texts.map(hashEmbed);
  }

  async getStatus(): Promise<ProviderStatus> {
    return { id: this.id, label: this.label, online: true, detail: "Always available (no LLM)" };
  }
}
