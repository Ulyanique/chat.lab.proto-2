/** Public contract of the model layer. Nothing outside modules/models imports a concrete provider. */

export type ModelTask = "chat" | "fast" | "docs" | "embeddings" | "rewrite" | "extraction" | "code";

export const MODEL_TASKS: { id: ModelTask; label: string; hint: string }[] = [
  { id: "chat", label: "Chat", hint: "Main LLM for regular conversation" },
  { id: "fast", label: "Fast operations", hint: "Small LLM for quick helper calls" },
  { id: "docs", label: "Document analysis", hint: "Specialised LLM for documents" },
  { id: "embeddings", label: "Embeddings", hint: "Embedding model for vector search" },
  { id: "rewrite", label: "Rewriting", hint: "Small LLM for query reformulation" },
  { id: "extraction", label: "Knowledge extraction", hint: "Extracts facts for memory" },
  { id: "code", label: "Code", hint: "Code-specialised LLM" },
];

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Optional structured context for providers that cannot generate text themselves. */
export interface GenerationHints {
  memory: string[];
  knowledge: { title: string; text: string }[];
  /** Results of tools an agent already ran (name + short text). */
  tools?: { name: string; text: string }[];
}

export interface GenerationRequest {
  model: string; // provider-local model name
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  contextWindow?: number;
  signal?: AbortSignal;
  hints?: GenerationHints;
}

export interface GenerationChunk {
  text?: string;
  done?: boolean;
  /** Final token count, if the provider reports it. */
  tokens?: number;
}

export interface ModelInfo {
  id: string; // `${provider}:${name}`
  provider: string;
  name: string;
  kind: "chat" | "embedding";
  contextWindow: number;
  sizeBytes?: number;
  family?: string;
  loaded: boolean;
  custom?: boolean;
}

export interface ProviderStatus {
  id: string;
  label: string;
  online: boolean;
  detail: string;
  url?: string;
}

export interface ModelProvider {
  id: string;
  label: string;
  initialize(): Promise<void>;
  listModels(): Promise<ModelInfo[]>;
  loadModel(name: string): Promise<void>;
  unloadModel(name: string): Promise<void>;
  generate(request: GenerationRequest): AsyncIterable<GenerationChunk>;
  embed?(model: string, texts: string[]): Promise<number[][]>;
  getStatus(): Promise<ProviderStatus>;
}

export const makeModelId = (provider: string, name: string) => `${provider}:${name}`;
export function splitModelId(id: string): { provider: string; name: string } {
  const i = id.indexOf(":");
  return { provider: id.slice(0, i), name: id.slice(i + 1) };
}
