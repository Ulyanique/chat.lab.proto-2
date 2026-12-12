import type {
  GenerationChunk,
  GenerationRequest,
  ModelInfo,
  ModelProvider,
  ProviderStatus,
} from "../types";

async function timedFetch(url: string, init: RequestInit & { timeoutMs?: number } = {}) {
  const { timeoutMs = 2000, ...rest } = init;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  rest.signal?.addEventListener("abort", () => ctrl.abort());
  try {
    return await fetch(url, { ...rest, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

/** Adapter for a local Ollama server. */
export class OllamaProvider implements ModelProvider {
  id = "ollama";
  label = "Ollama";
  constructor(private getUrl: () => Promise<string>) {}

  async initialize() {}

  async listModels(): Promise<ModelInfo[]> {
    const url = await this.getUrl();
    try {
      const [tags, ps] = await Promise.all([
        timedFetch(`${url}/api/tags`).then((r) => r.json() as Promise<{ models?: OllamaTag[] }>),
        timedFetch(`${url}/api/ps`)
          .then((r) => r.json() as Promise<{ models?: { name: string }[] }>)
          .catch(() => ({ models: [] as { name: string }[] })),
      ]);
      const running = new Set((ps.models ?? []).map((m) => m.name));
      return (tags.models ?? []).map((m) => ({
        id: `ollama:${m.name}`,
        provider: "ollama",
        name: m.name,
        kind: /embed|bge|minilm|e5/i.test(m.name) ? ("embedding" as const) : ("chat" as const),
        contextWindow: 4096,
        sizeBytes: m.size,
        family: m.details?.family,
        loaded: running.has(m.name),
      }));
    } catch {
      return [];
    }
  }

  async loadModel(name: string) {
    const url = await this.getUrl();
    const res = await timedFetch(`${url}/api/generate`, {
      method: "POST",
      body: JSON.stringify({ model: name, keep_alive: "10m" }),
      timeoutMs: 120_000,
    });
    if (!res.ok) throw new Error(`Ollama: cannot load ${name} (${res.status})`);
  }

  async unloadModel(name: string) {
    const url = await this.getUrl();
    const res = await timedFetch(`${url}/api/generate`, {
      method: "POST",
      body: JSON.stringify({ model: name, keep_alive: 0 }),
      timeoutMs: 15_000,
    });
    if (!res.ok) throw new Error(`Ollama: cannot unload ${name} (${res.status})`);
  }

  async *generate(req: GenerationRequest): AsyncIterable<GenerationChunk> {
    const url = await this.getUrl();
    const res = await fetch(`${url}/api/chat`, {
      method: "POST",
      signal: req.signal,
      body: JSON.stringify({
        model: req.model,
        messages: req.messages,
        stream: true,
        options: {
          temperature: req.temperature,
          num_predict: req.maxTokens,
          num_ctx: req.contextWindow,
        },
      }),
    });
    if (!res.ok || !res.body) throw new Error(`Ollama error ${res.status}: ${await res.text().catch(() => "")}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const j = JSON.parse(line) as { message?: { content?: string }; done?: boolean; eval_count?: number; error?: string };
        if (j.error) throw new Error(j.error);
        if (j.message?.content) yield { text: j.message.content };
        if (j.done) yield { done: true, tokens: j.eval_count };
      }
    }
  }

  async embed(model: string, texts: string[]) {
    const url = await this.getUrl();
    const res = await timedFetch(`${url}/api/embed`, {
      method: "POST",
      body: JSON.stringify({ model, input: texts }),
      timeoutMs: 60_000,
    });
    if (!res.ok) throw new Error(`Ollama embed error ${res.status}`);
    const j = (await res.json()) as { embeddings: number[][] };
    return j.embeddings;
  }

  async getStatus(): Promise<ProviderStatus> {
    const url = await this.getUrl();
    try {
      const r = await timedFetch(`${url}/api/version`, { timeoutMs: 1200 });
      const j = (await r.json()) as { version?: string };
      return { id: this.id, label: this.label, online: true, detail: `v${j.version ?? "?"}`, url };
    } catch {
      return { id: this.id, label: this.label, online: false, detail: "Not reachable", url };
    }
  }
}

interface OllamaTag {
  name: string;
  size?: number;
  details?: { family?: string };
}
