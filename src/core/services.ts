export type ServiceStatus = "stopped" | "starting" | "running" | "idle" | "busy" | "error";

export interface ServiceInfo {
  id: string;
  name: string;
  status: ServiceStatus;
  detail?: string;
  since: number;
  processed: number;
}

const g = globalThis as typeof globalThis & { __lacServices?: Map<string, ServiceInfo> };
const registry = (g.__lacServices ??= new Map<string, ServiceInfo>());

export const SERVICE_DEFS: { id: string; name: string }[] = [
  { id: "core", name: "Core Service" },
  { id: "chat", name: "Chat Service" },
  { id: "scheduler", name: "Scheduler" },
  { id: "memory-worker", name: "Memory Worker" },
  { id: "indexing-worker", name: "Indexing Worker" },
  { id: "learning-worker", name: "Learning Worker" },
  { id: "model-worker", name: "Model Worker" },
  { id: "monitoring-worker", name: "Monitoring Worker" },
];

for (const d of SERVICE_DEFS) {
  if (!registry.has(d.id)) registry.set(d.id, { ...d, status: "stopped", since: Date.now(), processed: 0 });
}

export function setServiceStatus(id: string, status: ServiceStatus, detail?: string) {
  const s = registry.get(id);
  if (!s) return;
  if (s.status !== status) s.since = Date.now();
  s.status = status;
  s.detail = detail;
}

export function countProcessed(id: string) {
  const s = registry.get(id);
  if (s) s.processed += 1;
}

export function listServices(): ServiceInfo[] {
  return SERVICE_DEFS.map((d) => registry.get(d.id)!);
}
