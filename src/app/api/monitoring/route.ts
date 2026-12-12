import { readJson, route } from "@/core/errors";
import { dbHealth, generationMetrics, recentErrors, resourceSnapshot } from "@/modules/monitoring/system";
import { queueSnapshot, retryFailed } from "@/modules/scheduler/scheduler";
import { bus } from "@/modules/events/bus";
import { resolveModel } from "@/modules/models/manager";
import { memoryStats } from "@/modules/memory/service";
import { learningStatus } from "@/modules/learning/feedback";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const [res, queue, metrics, errors, db, model, memory, learning] = await Promise.all([
    resourceSnapshot(),
    queueSnapshot(),
    generationMetrics(),
    recentErrors(),
    dbHealth(),
    resolveModel("chat"),
    memoryStats(),
    learningStatus(),
  ]);
  return {
    ...res,
    queue,
    metrics,
    errors,
    db,
    model,
    memory,
    learning: { feedback: learning.feedback, datasets: learning.datasets.length, evals: learning.evals.length },
    events: bus.stats(),
  };
});

export const POST = route(async (req) => {
  const body = await readJson<{ action?: string }>(req);
  if (body.action === "retry-failed") return { retried: await retryFailed() };
  return { ok: false };
});
