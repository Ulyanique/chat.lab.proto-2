import type {
  GenerationChunk,
  GenerationRequest,
  ModelInfo,
  ModelProvider,
  ProviderStatus,
} from "../types";

/**
 * Adapter for any local server exposing the OpenAI-compatible HTTP API
 * (LM Studio, llama.cpp `llama-server`, vLLM, ...).
 */
export class OpenAICompatProvider implements ModelProvider {
  constructor(
    public id: string,
    public label: string,
    private getUrl: () => Promise<string>,
  ) {}

  async initialize() {}

  private async get<T>(path: string, timeoutMs = 2000): Promise<T> {
    const url = await this.getUrl();
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(`${url}${path}`, { signal: ctrl.signal });
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as T;
    } finally {
      clearTimeout(t);
    }
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const j = await this.get<{ data?: { id: string }[] }>("/models");
      return (j.data ?? []).map((m) => ({
        id: `${this.id}:${m.id}`,
        provider: this.id,
        name: m.id,
        kind: /embed/i.test(m.id) ? ("embedding" as const) : ("chat" as const),
        contextWindow: 4096,
        loaded: true,
      }));
    } catch {
      return [];
    }
  }

  // These servers manage model lifetime themselves.
  async loadModel() {}
  async unloadModel() {}

  async *generate(req: GenerationRequest): AsyncIterable<GenerationChunk> {
    const url = await this.getUrl();
    const res = await fetch(`${url}/chat/completions`, {
      method: "POST",
      signal: req.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: req.model,
        messages: req.messages,
        stream: true,
        temperature: req.temperature,
        max_tokens: req.maxTokens,
      }),
    });
    if (!res.ok || !res.body) throw new Error(`${this.label} error ${res.status}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let tokens = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          yield { done: true, tokens };
          return;
        }
        try {
          const j = JSON.parse(data) as { choices?: { delta?: { content?: string } }[] };
          const text = j.choices?.[0]?.delta?.content;
          if (text) {
            tokens++;
            yield { text };
          }
        } catch {
          /* ignore partial frames */
        }
      }
    }
    yield { done: true, tokens };
  }

  async embed(model: string, texts: string[]) {
    const url = await this.getUrl();
    const r = await fetch(`${url}/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, input: texts }),
    });
    if (!r.ok) throw new Error(`${this.label} embed error ${r.status}`);
    const j = (await r.json()) as { data: { embedding: number[] }[] };
    return j.data.map((d) => d.embedding);
  }

  async getStatus(): Promise<ProviderStatus> {
    const url = await this.getUrl();
    try {
      await this.get("/models", 1200);
      return { id: this.id, label: this.label, online: true, detail: "Server reachable", url };
    } catch {
      return { id: this.id, label: this.label, online: false, detail: "Not reachable", url };
    }
  }
}
