import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { agents, conversations, messages, type MessageMeta } from "@/db/schema";
import { getSettings } from "@/core/config";
import { approxTokens } from "@/lib/text";
import { getProfileRecords, searchMemory } from "@/modules/memory/service";
import { searchKnowledge } from "@/modules/knowledge/service";
import type { ChatMessage, GenerationHints } from "@/modules/models/types";

/** Prompt Engine: assembles the system prompt from independent context sections. */
export function buildSystemPrompt(parts: {
  profileName?: string;
  instructions?: string;
  agentPrompt?: string;
  profile: string[];
  memory: string[];
  knowledge: { title: string; text: string }[];
  language: "auto" | "ru" | "en";
}): string {
  const lines: string[] = [
    "You are LOCAL AI CORE, a personal assistant running fully locally on the user's computer. Be accurate, concise and direct. If you do not know something, say so.",
  ];
  if (parts.language === "ru") lines.push("Always answer in Russian.");
  else if (parts.language === "en") lines.push("Always answer in English.");
  else lines.push("Answer in the language the user writes in.");
  if (parts.agentPrompt) lines.push(parts.agentPrompt);
  if (parts.profileName) lines.push(`The user's name is ${parts.profileName}.`);
  if (parts.instructions) lines.push(`User instructions: ${parts.instructions}`);
  if (parts.profile.length) lines.push("## About the user\n" + parts.profile.map((m) => `- ${m}`).join("\n"));
  if (parts.memory.length) lines.push("## Relevant memory\n" + parts.memory.map((m) => `- ${m}`).join("\n"));
  if (parts.knowledge.length) {
    lines.push(
      "## Knowledge base excerpts (cite as [n] when you use them)\n" +
        parts.knowledge.map((k, i) => `[${i + 1}] ${k.title}:\n${k.text}`).join("\n\n"),
    );
  }
  return lines.join("\n\n");
}

export interface BuiltContext {
  messages: ChatMessage[];
  hints: GenerationHints;
  sources: NonNullable<MessageMeta["sources"]>;
  memory: NonNullable<MessageMeta["memory"]>;
}

/**
 * Context Manager: selects only the relevant information for this request —
 * profile, memory hits, knowledge chunks, and as much recent history as fits the context budget.
 */
export async function buildContext(
  conversationId: string,
  opts: { useMemory: boolean; useKnowledge: boolean; contextWindow: number },
): Promise<BuiltContext> {
  const s = await getSettings();
  const history = await db
    .select({ id: messages.id, role: messages.role, content: messages.content })
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(asc(messages.createdAt));
  const lastUser = [...history].reverse().find((m) => m.role === "user");
  const prevUser = [...history].reverse().filter((m) => m.role === "user")[1];
  // Heuristic query reformulation: short follow-ups borrow the previous question.
  let query = lastUser?.content.slice(0, 1500) ?? "";
  if (query.length < 40 && prevUser) query = `${prevUser.content.slice(0, 500)} ${query}`;

  const [conv] = await db.select().from(conversations).where(eq(conversations.id, conversationId));
  let agentPrompt: string | undefined;
  if (conv?.agentId) {
    const [a] = await db.select().from(agents).where(eq(agents.id, conv.agentId));
    agentPrompt = a?.systemPrompt || undefined;
  }

  const profileHits = opts.useMemory && s.memory.enabled ? await getProfileRecords() : [];
  const memHits =
    opts.useMemory && s.memory.enabled
      ? (await searchMemory(query, s.memory.retrieveLimit, { touch: true })).filter((h) => !profileHits.some((p) => p.id === h.id))
      : [];
  const kHits = opts.useKnowledge && s.knowledge.enabled ? await searchKnowledge(query, s.knowledge.topK) : [];

  const system = buildSystemPrompt({
    profileName: s.profile.name || undefined,
    instructions: s.profile.instructions || undefined,
    agentPrompt,
    profile: profileHits.map((p) => p.content),
    memory: memHits.map((m) => m.content),
    knowledge: kHits.map((k) => ({ title: k.title, text: k.text })),
    language: s.profile.language,
  });

  // History budget: window - reserved answer - system prompt.
  let budget = opts.contextWindow - s.generation.maxTokens - approxTokens(system) - 64;
  budget = Math.max(budget, 512);
  const picked: ChatMessage[] = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role === "system") continue;
    const cost = approxTokens(m.content);
    if (cost > budget && picked.length > 0) break;
    budget -= cost;
    picked.unshift({ role: m.role as "user" | "assistant", content: m.content });
  }

  return {
    messages: [{ role: "system", content: system }, ...picked],
    hints: {
      memory: [...profileHits, ...memHits].map((m) => m.content),
      knowledge: kHits.map((k) => ({ title: k.title, text: k.text })),
    },
    sources: kHits.map((k) => ({
      documentId: k.documentId,
      title: k.title,
      chunkIndex: k.chunkIndex,
      score: Math.round(k.score * 100) / 100,
      snippet: k.text.replace(/\s+/g, " ").slice(0, 240),
    })),
    memory: [...profileHits, ...memHits].map((m) => ({ id: m.id, type: m.type, content: m.content })),
  };
}
