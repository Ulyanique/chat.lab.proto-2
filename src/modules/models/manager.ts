import { eq } from "drizzle-orm";
import { db } from "@/db";
import { customModels } from "@/db/schema";
import { getSettings, updateSettings } from "@/core/config";
import { AppError } from "@/core/errors";
import { bus } from "@/modules/events/bus";
import { setServiceStatus } from "@/core/services";
import { BuiltinProvider, hashEmbed } from "./providers/builtin";
import { OllamaProvider } from "./providers/ollama";
import { OpenAICompatProvider } from "./providers/openai-compat";
import {
  type ChatMessage,
  type GenerationRequest,
  type ModelInfo,
  type ModelProvider,
  type ModelTask,
  type ProviderStatus,
  makeModelId,
  splitModelId,
  MODEL_TASKS,
} from "./types";

/** Provider registry — the only place that knows concrete provider classes. */
function createProviders(): Map<string, ModelProvider> {
  const url = <K extends "ollamaUrl" | "lmstudioUrl" | "llamacppUrl">(k: K) => async () => (await getSettings()).providers[k];
  const list: ModelProvider[] = [
    new BuiltinProvider(),
    new OllamaProvider(url("ollamaUrl")),
    new OpenAICompatProvider("lmstudio", "LM Studio", url("lmstudioUrl")),
    new OpenAICompatProvider("llamacpp", "llama.cpp", url("llamacppUrl")),
  ];
  return new Map(list.map((p) => [p.id, p]));
}

const g = globalThis as typeof globalThis & {
  __lacProviders?: Map<string, ModelProvider>;
  __lacStatusCache?: Map<string, { at: number; s: ProviderStatus }>;
};
const providers = (g.__lacProviders ??= createProviders());
const statusCache = (g.__lacStatusCache ??= new Map());

export function getProvider(id: string): ModelProvider {
  const p = providers.get(id);
  if (!p) throw new AppError(`Unknown provider: ${id}`, 404, "not_found");
  return p;
}

export async function providerStatus(id: string, maxAgeMs = 4000): Promise<ProviderStatus> {
  const hit = statusCache.get(id);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.s;
  const s = await getProvider(id).getStatus();
  statusCache.set(id, { at: Date.now(), s });
  return s;
}

export async function allProviderStatus(): Promise<ProviderStatus[]> {
  return Promise.all([...providers.keys()].map((id) => providerStatus(id)));
}

export async function listModels(): Promise<ModelInfo[]> {
  const found = (await Promise.all([...providers.values()].map((p) => p.listModels().catch(() => [] as ModelInfo[])))).flat();
  const custom = await db.select().from(customModels);
  const ids = new Set(found.map((m) => m.id));
  for (const c of custom) {
    const id = makeModelId(c.provider, c.name);
    if (ids.has(id)) {
      const m = found.find((x) => x.id === id)!;
      m.custom = true;
      m.contextWindow = c.contextWindow;
      continue;
    }
    found.push({
      id,
      provider: c.provider,
      name: c.name,
      kind: c.kind === "embedding" ? "embedding" : "chat",
      contextWindow: c.contextWindow,
      loaded: false,
      custom: true,
    });
  }
  return found;
}

export async function addCustomModel(input: { provider: string; name: string; kind?: string; contextWindow?: number }) {
  getProvider(input.provider);
  if (!input.name?.trim()) throw new AppError("Model name is required");
  const id = makeModelId(input.provider, input.name.trim());
  await db
    .insert(customModels)
    .values({
      id,
      provider: input.provider,
      name: input.name.trim(),
      kind: input.kind === "embedding" ? "embedding" : "chat",
      contextWindow: input.contextWindow ?? 4096,
    })
    .onConflictDoNothing();
  return id;
}

export async function removeCustomModel(id: string) {
  await db.delete(customModels).where(eq(customModels.id, id));
}

export async function loadModel(id: string) {
  const { provider, name } = splitModelId(id);
  setServiceStatus("model-worker", "busy", `loading ${id}`);
  try {
    await getProvider(provider).loadModel(name);
    await bus.emit("model.loaded", { modelId: id });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await bus.emit("model.error", { modelId: id, error });
    throw new AppError(error, 502, "provider_error");
  } finally {
    setServiceStatus("model-worker", "idle");
  }
}

export async function unloadModel(id: string) {
  const { provider, name } = splitModelId(id);
  try {
    await getProvider(provider).unloadModel(name);
    await bus.emit("model.unloaded", { modelId: id });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await bus.emit("model.error", { modelId: id, error });
    throw new AppError(error, 502, "provider_error");
  }
}

export interface ResolvedModel {
  id: string;
  provider: string;
  name: string;
  contextWindow: number;
  fellBack: boolean;
}

const FALLBACK: ResolvedModel = {
  id: "builtin:fallback",
  provider: "builtin",
  name: "fallback",
  contextWindow: 4096,
  fellBack: true,
};

/** Resolves which concrete model serves a task. Falls back to the built-in provider when the provider is offline. */
export async function resolveModel(task: ModelTask): Promise<ResolvedModel> {
  const s = await getSettings();
  const bound = s.bindings[task] ?? s.bindings.chat;
  const { provider, name } = splitModelId(bound);
  if (!providers.has(provider)) return { ...FALLBACK };
  if (provider === "builtin") {
    return { id: bound, provider, name, contextWindow: s.generation.contextWindow, fellBack: false };
  }
  const st = await providerStatus(provider);
  if (!st.online) return { ...FALLBACK };
  return { id: bound, provider, name, contextWindow: s.generation.contextWindow, fellBack: false };
}

/** Model Router: picks the task class for a user request. */
export function routeTask(text: string): ModelTask {
  const codey = /```|\b(function|class|def|import|const|npm|git|sql|regex|bug|stacktrace|typescript|python|javascript|код|функци\w+|скрипт|баг|ошибк\w+ в)\b/i;
  return codey.test(text) ? "code" : "chat";
}

export async function* streamGenerate(task: ModelTask, req: Omit<GenerationRequest, "model">) {
  const m = await resolveModel(task);
  const s = await getSettings();
  const provider = getProvider(m.provider);
  const stream = provider.generate({
    temperature: s.generation.temperature,
    maxTokens: s.generation.maxTokens,
    contextWindow: m.contextWindow,
    ...req,
    model: m.name,
  });
  return yield* wrap(stream, m);
}

async function* wrap(stream: AsyncIterable<import("./types").GenerationChunk>, m: ResolvedModel) {
  for await (const c of stream) yield { ...c, model: m };
}

/** Non-streaming helper for internal tasks (agents, extraction, evaluation). */
export async function generateText(
  task: ModelTask,
  messages: ChatMessage[],
  opts: { signal?: AbortSignal; hints?: GenerationRequest["hints"]; maxTokens?: number } = {},
) {
  let text = "";
  let tokens = 0;
  let model: ResolvedModel | null = null;
  const started = Date.now();
  for await (const c of streamGenerate(task, { messages, ...opts })) {
    model = c.model;
    if (c.text) text += c.text;
    if (c.tokens) tokens = c.tokens;
  }
  const durationMs = Date.now() - started;
  if (!tokens) tokens = Math.ceil(text.length / 4);
  return { text, tokens, durationMs, tokensPerSec: tokens / Math.max(durationMs / 1000, 0.001), model: model ?? (await resolveModel(task)) };
}

/** Embedding adapter: uses the model bound to "embeddings", falls back to local hashing. */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (!texts.length) return [];
  try {
    const m = await resolveModel("embeddings");
    if (m.provider !== "builtin") {
      const p = getProvider(m.provider);
      if (p.embed) return await p.embed(m.name, texts);
    }
  } catch {
    /* fall through to local embedder */
  }
  return texts.map(hashEmbed);
}

export function cosine(a: number[] | null | undefined, b: number[] | null | undefined): number {
  if (!a || !b || a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na * nb) || 1);
}

/** Binding management with history, enabling rollback of the working configuration. */
export async function setBindings(patch: Partial<Record<ModelTask, string>>) {
  const s = await getSettings();
  const valid = new Set(MODEL_TASKS.map((t) => t.id));
  const next = { ...s.bindings };
  for (const [k, v] of Object.entries(patch)) {
    if (valid.has(k as ModelTask) && typeof v === "string" && v.includes(":")) next[k as ModelTask] = v;
  }
  const history = [s.bindings, ...s.bindingHistory].slice(0, 10);
  return updateSettings({ bindings: next, bindingHistory: history });
}

export async function rollbackBindings() {
  const s = await getSettings();
  const [prev, ...rest] = s.bindingHistory;
  if (!prev) throw new AppError("No previous configuration to roll back to");
  // updateSettings merges arrays by replacement, so history is replaced explicitly.
  return updateSettings({ bindings: prev, bindingHistory: rest });
}
