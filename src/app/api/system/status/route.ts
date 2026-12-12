import { route } from "@/core/errors";
import { getSettings } from "@/core/config";
import { listServices } from "@/core/services";
import { bus } from "@/modules/events/bus";
import { allProviderStatus, resolveModel } from "@/modules/models/manager";
import { dbHealth } from "@/modules/monitoring/system";
import { queueSnapshot } from "@/modules/scheduler/scheduler";
import { memoryStats } from "@/modules/memory/service";
import { knowledgeStats } from "@/modules/knowledge/service";
import { chatStats } from "@/modules/chat/repository";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const [s, model, providers, db, queue, memory, knowledge, chat] = await Promise.all([
    getSettings(),
    resolveModel("chat"),
    allProviderStatus(),
    dbHealth(),
    queueSnapshot(),
    memoryStats(),
    knowledgeStats(),
    chatStats(),
  ]);
  const services = listServices();
  const status = !db.ok ? "error" : services.some((x) => x.status === "error") ? "degraded" : "online";
  return {
    status,
    version: "1.0.0",
    model: { id: model.id, fellBack: model.fellBack, llmConnected: model.provider !== "builtin" },
    memoryEnabled: s.memory.enabled,
    providers,
    db,
    services,
    queue: { queued: queue.queued, running: queue.running, failed: queue.failed, paused: queue.paused },
    counts: { memory, knowledge, chat },
    events: bus.stats(),
  };
});
