import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { evalRuns } from "@/db/schema";
import { getSettings } from "@/core/config";
import { AppError, notFound } from "@/core/errors";
import { getProvider, providerStatus, rollbackBindings, setBindings } from "@/modules/models/manager";
import { splitModelId } from "@/modules/models/types";
import { userActivity } from "@/modules/scheduler/scheduler";

interface EvalCase {
  id: string;
  kind: "accuracy" | "instruction" | "language" | "code";
  prompt: string;
  check: (answer: string) => boolean;
}

/** Fixed regression suite: a candidate must not lose abilities the working model already has. */
export const EVAL_SUITE: EvalCase[] = [
  { id: "math", kind: "accuracy", prompt: "What is 12 * 8? Answer with just the number.", check: (a) => /\b96\b/.test(a) },
  { id: "exact", kind: "instruction", prompt: "Reply with exactly one word: PONG", check: (a) => /pong/i.test(a) && a.trim().length < 24 },
  { id: "fact-ru", kind: "language", prompt: "Назови столицу Франции одним словом.", check: (a) => /париж/i.test(a) },
  { id: "list", kind: "instruction", prompt: "List three primary colors, comma-separated, nothing else.", check: (a) => (a.match(/red|blue|yellow|green/gi) ?? []).length >= 3 && a.length < 80 },
  { id: "code", kind: "code", prompt: "Write a Python function add(a, b) that returns the sum. Code only.", check: (a) => /def\s+add/.test(a) && /return/.test(a) },
  { id: "translate", kind: "language", prompt: "Translate to English: «Привет, мир». Answer with the translation only.", check: (a) => /hello/i.test(a) },
];

export async function runEvaluation(modelId: string) {
  const { provider, name } = splitModelId(modelId);
  const p = getProvider(provider);
  if (!(await providerStatus(provider)).online) throw new AppError(`Provider '${provider}' is offline`, 503, "offline");
  const s = await getSettings();

  const details: Record<string, unknown>[] = [];
  let passed = 0;
  let totalMs = 0;
  let totalTokens = 0;
  userActivity.begin();
  try {
    for (const c of EVAL_SUITE) {
      const t0 = Date.now();
      let answer = "";
      let tokens = 0;
      let error: string | null = null;
      try {
        for await (const ch of p.generate({
          model: name,
          messages: [{ role: "user", content: c.prompt }],
          temperature: 0,
          maxTokens: 200,
          contextWindow: s.generation.contextWindow,
          signal: AbortSignal.timeout(90_000),
        })) {
          if (ch.text) answer += ch.text;
          if (ch.tokens) tokens = ch.tokens;
        }
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      const ms = Date.now() - t0;
      const ok = !error && c.check(answer);
      if (ok) passed++;
      totalMs += ms;
      totalTokens += tokens || Math.ceil(answer.length / 4);
      details.push({ id: c.id, kind: c.kind, ok, ms, answer: answer.slice(0, 160), error });
    }
  } finally {
    userActivity.end();
  }

  const score = passed / EVAL_SUITE.length;
  const [baseline] = await db
    .select()
    .from(evalRuns)
    .where(eq(evalRuns.modelId, s.bindings.chat))
    .orderBy(desc(evalRuns.createdAt))
    .limit(1);
  const verdict = !baseline || modelId === s.bindings.chat ? "none" : score >= baseline.score ? "better" : "worse";
  const [run] = await db
    .insert(evalRuns)
    .values({
      modelId,
      provider,
      score,
      latencyMs: Math.round(totalMs / EVAL_SUITE.length),
      tokensPerSec: Math.round((totalTokens / Math.max(totalMs / 1000, 0.001)) * 10) / 10,
      details,
      verdict,
    })
    .returning();
  return run;
}

/** A candidate replaces the working chat model only if it did not regress against it. */
export async function promoteModel(runId: string) {
  const [run] = await db.select().from(evalRuns).where(eq(evalRuns.id, runId));
  if (!run) throw notFound("Evaluation run");
  const s = await getSettings();
  if (run.modelId === s.bindings.chat) throw new AppError("This model is already the working chat model");
  const [baseline] = await db.select().from(evalRuns).where(eq(evalRuns.modelId, s.bindings.chat)).orderBy(desc(evalRuns.createdAt)).limit(1);
  if (baseline && run.score < baseline.score) {
    throw new AppError(
      `Refused: candidate scored ${Math.round(run.score * 100)}% < working model ${Math.round(baseline.score * 100)}%`,
      409,
      "regression",
    );
  }
  await setBindings({ chat: run.modelId });
  await db.update(evalRuns).set({ verdict: "promoted" }).where(eq(evalRuns.id, run.id));
  return { promoted: run.modelId };
}

export const rollbackModel = rollbackBindings;
