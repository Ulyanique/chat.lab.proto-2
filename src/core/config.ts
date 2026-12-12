import { eq } from "drizzle-orm";
import { db } from "@/db";
import { settings } from "@/db/schema";
import type { ModelTask } from "@/modules/models/types";

export interface AppSettings {
  providers: { ollamaUrl: string; lmstudioUrl: string; llamacppUrl: string };
  bindings: Record<ModelTask, string>;
  bindingHistory: Record<string, string>[];
  generation: { temperature: number; maxTokens: number; contextWindow: number };
  memory: {
    enabled: boolean;
    autoExtract: boolean;
    disabledTypes: string[];
    retrieveLimit: number;
    forgetAfterDays: number;
  };
  knowledge: { enabled: boolean; topK: number; chunkSize: number; chunkOverlap: number };
  runtime: { pauseBackgroundDuringChat: boolean; minFreeRamMb: number };
  security: { allowFsWrite: boolean };
  profile: { name: string; language: "auto" | "ru" | "en"; instructions: string };
}

export const DEFAULT_SETTINGS: AppSettings = {
  providers: {
    ollamaUrl: process.env.OLLAMA_URL ?? "http://127.0.0.1:11434",
    lmstudioUrl: process.env.LMSTUDIO_URL ?? "http://127.0.0.1:1234/v1",
    llamacppUrl: process.env.LLAMACPP_URL ?? "http://127.0.0.1:8080/v1",
  },
  bindings: {
    chat: "builtin:fallback",
    fast: "builtin:fallback",
    docs: "builtin:fallback",
    embeddings: "builtin:hash-embed",
    rewrite: "builtin:fallback",
    extraction: "builtin:fallback",
    code: "builtin:fallback",
  },
  bindingHistory: [],
  generation: { temperature: 0.7, maxTokens: 1024, contextWindow: 4096 },
  memory: { enabled: true, autoExtract: true, disabledTypes: [], retrieveLimit: 5, forgetAfterDays: 90 },
  knowledge: { enabled: true, topK: 4, chunkSize: 800, chunkOverlap: 120 },
  runtime: { pauseBackgroundDuringChat: true, minFreeRamMb: 512 },
  security: { allowFsWrite: false },
  profile: { name: "", language: "auto", instructions: "" },
};

const KEY = "app";
let cache: { at: number; value: AppSettings } | null = null;

function merge<T>(base: T, patch: unknown): T {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
    return (patch === undefined ? base : (patch as T)) ?? base;
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (!(k in out)) continue; // ignore unknown keys
    out[k] = merge(out[k], v);
  }
  return out as T;
}

export async function getSettings(): Promise<AppSettings> {
  if (cache && Date.now() - cache.at < 3000) return cache.value;
  const rows = await db.select().from(settings).where(eq(settings.key, KEY));
  const value = merge(DEFAULT_SETTINGS, rows[0]?.value);
  cache = { at: Date.now(), value };
  return value;
}

export async function updateSettings(patch: Record<string, unknown>): Promise<AppSettings> {
  const current = await getSettings();
  const next = merge(current, patch);
  await db
    .insert(settings)
    .values({ key: KEY, value: next })
    .onConflictDoUpdate({ target: settings.key, set: { value: next, updatedAt: new Date() } });
  cache = { at: Date.now(), value: next };
  return next;
}
