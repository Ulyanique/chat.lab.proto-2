import { and, asc, desc, eq, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { datasets, evalRuns, feedback, messages, settings, trainingRuns } from "@/db/schema";
import { AppError, notFound } from "@/core/errors";
import { bus } from "@/modules/events/bus";
import { PRIORITY, enqueue } from "@/modules/scheduler/scheduler";
import { tokenize } from "@/lib/text";

/** Feedback Collector */
export async function submitFeedback(input: { messageId: string; rating: number; correction?: string | null }) {
  if (input.rating !== 1 && input.rating !== -1 && input.rating !== 0) throw new AppError("rating must be 1, -1 or 0");
  const [msg] = await db.select().from(messages).where(eq(messages.id, input.messageId));
  if (!msg || msg.role !== "assistant") throw notFound("Assistant message");
  if (input.rating === 0 && !input.correction) {
    await db.delete(feedback).where(eq(feedback.messageId, msg.id));
    return { cleared: true };
  }
  const correction = input.correction?.trim().slice(0, 8000) || null;
  const rating = input.rating === 0 ? -1 : input.rating;
  await db
    .insert(feedback)
    .values({ messageId: msg.id, conversationId: msg.conversationId, rating, correction })
    .onConflictDoUpdate({ target: feedback.messageId, set: { rating, correction, createdAt: new Date() } });
  void bus.emit("learning.feedback.received", { messageId: msg.id, rating });
  return { ok: true };
}

export interface Insights {
  at: string;
  positive: number;
  negative: number;
  corrections: number;
  byModel: { model: string; positive: number; negative: number }[];
  weakTopics: { term: string; count: number }[];
  preferred: { avgLength: number; codeShare: number };
}

const INSIGHT_KEY = "learning.insights";

/** Experience Analyzer: aggregates feedback into insights (job: learning.analyze). */
export async function analyzeExperience(): Promise<Insights> {
  const rows = await db
    .select({ rating: feedback.rating, correction: feedback.correction, meta: messages.meta, content: messages.content, convId: messages.conversationId, createdAt: messages.createdAt })
    .from(feedback)
    .innerJoin(messages, eq(messages.id, feedback.messageId));
  const byModel = new Map<string, { positive: number; negative: number }>();
  const terms = new Map<string, number>();
  let goodLen = 0;
  let goodN = 0;
  let goodCode = 0;

  for (const r of rows) {
    const m = r.meta.model ?? "unknown";
    const cur = byModel.get(m) ?? { positive: 0, negative: 0 };
    if (r.rating > 0) {
      cur.positive++;
      goodLen += r.content.length;
      goodN++;
      if (r.content.includes("```")) goodCode++;
    } else {
      cur.negative++;
      // topic of the failed exchange = the user prompt that preceded this answer
      const [prev] = await db
        .select({ content: messages.content })
        .from(messages)
        .where(and(eq(messages.conversationId, r.convId), eq(messages.role, "user"), lt(messages.createdAt, r.createdAt)))
        .orderBy(desc(messages.createdAt))
        .limit(1);
      for (const t of new Set(tokenize(prev?.content ?? ""))) if (t.length > 3) terms.set(t, (terms.get(t) ?? 0) + 1);
    }
    byModel.set(m, cur);
  }
  const insights: Insights = {
    at: new Date().toISOString(),
    positive: rows.filter((r) => r.rating > 0).length,
    negative: rows.filter((r) => r.rating < 0).length,
    corrections: rows.filter((r) => r.correction).length,
    byModel: [...byModel].map(([model, v]) => ({ model, ...v })),
    weakTopics: [...terms].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([term, count]) => ({ term, count })),
    preferred: { avgLength: goodN ? Math.round(goodLen / goodN) : 0, codeShare: goodN ? Math.round((goodCode / goodN) * 100) : 0 },
  };
  await db
    .insert(settings)
    .values({ key: INSIGHT_KEY, value: insights })
    .onConflictDoUpdate({ target: settings.key, set: { value: insights, updatedAt: new Date() } });
  return insights;
}

export async function queueAnalysis() {
  await enqueue("learning.analyze", {}, { priority: PRIORITY.experience, dedupeKey: "learning.analyze", delayMs: 3000 });
}

export async function learningStatus() {
  const [ins] = await db.select().from(settings).where(eq(settings.key, INSIGHT_KEY));
  const [fb] = await db
    .select({
      total: sql<number>`count(*)::int`,
      pos: sql<number>`count(*) filter (where ${feedback.rating} > 0)::int`,
      neg: sql<number>`count(*) filter (where ${feedback.rating} < 0)::int`,
      corr: sql<number>`count(${feedback.correction})::int`,
    })
    .from(feedback);
  const ds = await db
    .select({ id: datasets.id, version: datasets.version, name: datasets.name, stats: datasets.stats, createdAt: datasets.createdAt })
    .from(datasets)
    .orderBy(desc(datasets.version))
    .limit(20);
  const evals = await db.select().from(evalRuns).orderBy(desc(evalRuns.createdAt)).limit(20);
  const training = await db.select().from(trainingRuns).orderBy(desc(trainingRuns.createdAt)).limit(10);
  const recentFeedback = await db
    .select({ id: feedback.id, rating: feedback.rating, correction: feedback.correction, createdAt: feedback.createdAt, snippet: sql<string>`left(${messages.content}, 140)` })
    .from(feedback)
    .innerJoin(messages, eq(messages.id, feedback.messageId))
    .orderBy(desc(feedback.createdAt))
    .limit(8);
  void asc;
  return { feedback: fb, insights: (ins?.value as Insights | undefined) ?? null, datasets: ds, evals, training, recentFeedback };
}
