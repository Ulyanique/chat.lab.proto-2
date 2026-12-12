import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { agentRuns, agents, type AgentStep } from "@/db/schema";
import { AppError, notFound } from "@/core/errors";
import { bus } from "@/modules/events/bus";
import { generateText } from "@/modules/models/manager";
import type { ModelTask } from "@/modules/models/types";
import { userActivity } from "@/modules/scheduler/scheduler";
import { executeTool, getTool } from "@/modules/tools/registry";

export type AgentRow = typeof agents.$inferSelect;
export type AgentStatus = "idle" | "busy" | "disabled";
export interface AgentTask {
  input: string;
}
export interface AgentResult {
  runId: string;
  output: string;
  steps: AgentStep[];
  model: string;
}

/** Unified agent contract (spec §12). */
export interface Agent {
  id: string;
  name: string;
  description: string;
  initialize(): Promise<void>;
  execute(task: AgentTask): Promise<AgentResult>;
  getStatus(): AgentStatus;
}

const BUILTIN: Omit<AgentRow, "createdAt" | "builtin" | "enabled">[] = [
  {
    id: "research",
    name: "Research Agent",
    description: "Finds information in the local knowledge base and memory, then summarises it with sources.",
    systemPrompt: "You are a research agent. Use only the supplied tool results; cite document titles; say clearly when nothing was found.",
    tools: ["knowledge.search", "memory.search", "time.now"],
    modelTask: "chat",
    maxSteps: 4,
  },
  {
    id: "coding",
    name: "Coding Agent",
    description: "Helps with code: reads files from the workspace sandbox and evaluates calculations.",
    systemPrompt: "You are a coding agent. Give correct, minimal code with short explanations. Use file contents from tool results when present.",
    tools: ["files.list", "files.read", "calculator"],
    modelTask: "code",
    maxSteps: 4,
  },
  {
    id: "writing",
    name: "Writing Agent",
    description: "Drafts and edits text using the user's stored preferences and style notes.",
    systemPrompt: "You are a writing agent. Produce clear, well-structured text that follows the user's remembered style preferences.",
    tools: ["memory.search", "knowledge.search"],
    modelTask: "chat",
    maxSteps: 3,
  },
  {
    id: "data-analysis",
    name: "Data Analysis Agent",
    description: "Performs calculations and reads data files from the workspace.",
    systemPrompt: "You are a data analysis agent. Show numeric results exactly as computed by tools; do not invent numbers.",
    tools: ["calculator", "files.list", "files.read"],
    modelTask: "chat",
    maxSteps: 4,
  },
  {
    id: "knowledge",
    name: "Knowledge Agent",
    description: "Answers questions strictly from the knowledge base and memory, with citations.",
    systemPrompt: "You are a knowledge agent. Answer strictly from the provided excerpts. If the answer is absent, say so.",
    tools: ["knowledge.search", "memory.search"],
    modelTask: "docs",
    maxSteps: 3,
  },
  {
    id: "system",
    name: "System Agent",
    description: "Reports on the host machine state. Read-only; no command execution.",
    systemPrompt: "You are a system agent. Report host facts from tool results. You cannot run commands or change anything.",
    tools: ["system.info", "time.now", "files.list"],
    modelTask: "fast",
    maxSteps: 3,
  },
];

export async function seedAgents() {
  for (const a of BUILTIN) {
    await db.insert(agents).values({ ...a, builtin: true, enabled: true }).onConflictDoNothing();
  }
}

const running = new Map<string, number>();

/** Rule-based planner: decides which allowed tools are relevant for the task. */
function plan(task: string, allowed: string[], maxSteps: number): { tool: string; input: Record<string, unknown> }[] {
  const steps: { tool: string; input: Record<string, unknown> }[] = [];
  const has = (id: string) => allowed.includes(id);
  if (has("knowledge.search")) steps.push({ tool: "knowledge.search", input: { query: task, limit: 4 } });
  if (has("memory.search")) steps.push({ tool: "memory.search", input: { query: task, limit: 4 } });
  const expr = task.match(/[\d(][\d\s+\-*/^%().,×÷]*[+\-*/^%×÷][\d\s+\-*/^%().,×÷]*\d\)?/)?.[0];
  if (has("calculator") && expr) steps.push({ tool: "calculator", input: { expression: expr.trim() } });
  if (has("system.info") && /систем|system|cpu|ram|памят|ресурс|процессор|hardware|железо/i.test(task)) steps.push({ tool: "system.info", input: {} });
  if (has("time.now") && /врем|дат|time|date|today|сегодня|сейчас|now/i.test(task)) steps.push({ tool: "time.now", input: {} });
  const file = task.match(/[\w./-]+\.\w{1,5}\b/)?.[0];
  if (has("files.read") && file && /\//.test(file) === false && !/^\d/.test(file)) steps.push({ tool: "files.read", input: { path: file } });
  else if (has("files.list") && /файл|file|folder|director|папк|workspace/i.test(task)) steps.push({ tool: "files.list", input: { path: "." } });
  return steps.slice(0, maxSteps);
}

class ConfiguredAgent implements Agent {
  id: string;
  name: string;
  description: string;
  constructor(private row: AgentRow) {
    this.id = row.id;
    this.name = row.name;
    this.description = row.description;
  }
  async initialize() {}
  getStatus(): AgentStatus {
    if (!this.row.enabled) return "disabled";
    return (running.get(this.id) ?? 0) > 0 ? "busy" : "idle";
  }

  async execute(task: AgentTask): Promise<AgentResult> {
    const input = task.input.trim();
    if (!input) throw new AppError("Task is empty");
    if (!this.row.enabled) throw new AppError("Agent is disabled", 409, "disabled");
    const [run] = await db.insert(agentRuns).values({ agentId: this.id, task: input }).returning();
    const steps: AgentStep[] = [];
    running.set(this.id, (running.get(this.id) ?? 0) + 1);
    userActivity.begin();
    await bus.emit("agent.task.started", { runId: run.id, agentId: this.id });
    try {
      const toolResults: { tool: string; output?: unknown; error?: string }[] = [];
      for (const s of plan(input, this.row.tools, this.row.maxSteps)) {
        const t0 = Date.now();
        const r = await executeTool(s.tool, s.input, { actor: `agent:${this.id}`, allowed: this.row.tools });
        steps.push({ kind: "tool", name: s.tool, input: s.input, output: r.ok ? r.output : r.error, ok: r.ok, ms: Date.now() - t0 });
        toolResults.push({ tool: s.tool, output: r.output, error: r.error });
      }
      if (!steps.length) steps.push({ kind: "note", name: "plan", output: "No tool is relevant for this task; answering directly.", ok: true, ms: 0 });

      const kHits = toolResults.find((r) => r.tool === "knowledge.search" && Array.isArray(r.output))?.output as { title: string; text: string }[] | undefined;
      const mHits = toolResults.find((r) => r.tool === "memory.search" && Array.isArray(r.output))?.output as { content: string }[] | undefined;
      const toolText = toolResults
        .map((r) => `### ${r.tool}\n${r.error ? "ERROR: " + r.error : JSON.stringify(r.output, null, 1).slice(0, 3500)}`)
        .join("\n\n");

      const t0 = Date.now();
      const gen = await generateText(
        this.row.modelTask as ModelTask,
        [
          { role: "system", content: `${this.row.systemPrompt}\nAvailable tools: ${this.row.tools.join(", ") || "none"}. You cannot use anything else.` },
          { role: "user", content: `Task: ${input}\n\nTool results:\n${toolText || "(none)"}` },
        ],
        {
          hints: {
            memory: (mHits ?? []).map((m) => m.content),
            knowledge: (kHits ?? []).map((k) => ({ title: k.title, text: k.text })),
            tools: toolResults
              .filter((r) => r.tool !== "knowledge.search" && r.tool !== "memory.search")
              .map((r) => ({ name: r.tool, text: r.error ? `error: ${r.error}` : JSON.stringify(r.output) })),
          },
        },
      );
      steps.push({ kind: "model", name: gen.model.id, ok: true, ms: Date.now() - t0, output: `${gen.tokens} tokens` });

      await db
        .update(agentRuns)
        .set({ status: "completed", steps, result: gen.text, modelId: gen.model.id, finishedAt: new Date() })
        .where(eq(agentRuns.id, run.id));
      await bus.emit("agent.task.completed", { runId: run.id, agentId: this.id });
      return { runId: run.id, output: gen.text, steps, model: gen.model.id };
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      await db.update(agentRuns).set({ status: "failed", steps, error, finishedAt: new Date() }).where(eq(agentRuns.id, run.id));
      await bus.emit("agent.task.failed", { runId: run.id, agentId: this.id, error });
      throw e;
    } finally {
      running.set(this.id, Math.max(0, (running.get(this.id) ?? 1) - 1));
      userActivity.end();
    }
  }
}

export async function getAgent(id: string): Promise<Agent> {
  const [row] = await db.select().from(agents).where(eq(agents.id, id));
  if (!row) throw notFound("Agent");
  const a = new ConfiguredAgent(row);
  await a.initialize();
  return a;
}

export async function listAgents() {
  const rows = await db.select().from(agents).orderBy(desc(agents.builtin), agents.name);
  return rows.map((r) => ({
    ...r,
    status: new ConfiguredAgent(r).getStatus(),
    toolDetails: r.tools.map((t) => getTool(t)?.name ?? t),
  }));
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
}

export async function saveAgent(input: Partial<AgentRow> & { name: string }, id?: string) {
  const tools = (input.tools ?? []).filter((t) => getTool(t));
  const values = {
    name: input.name.trim().slice(0, 60),
    description: (input.description ?? "").slice(0, 300),
    systemPrompt: (input.systemPrompt ?? "").slice(0, 4000),
    tools,
    modelTask: input.modelTask ?? "chat",
    maxSteps: Math.min(8, Math.max(1, Number(input.maxSteps) || 4)),
    enabled: input.enabled ?? true,
  };
  if (!values.name) throw new AppError("Name is required");
  if (id) {
    const [row] = await db.update(agents).set(values).where(eq(agents.id, id)).returning();
    if (!row) throw notFound("Agent");
    return row;
  }
  const base = slug(values.name) || "agent";
  const [row] = await db
    .insert(agents)
    .values({ ...values, id: `${base}-${Math.random().toString(36).slice(2, 6)}`, builtin: false })
    .returning();
  return row;
}

export async function deleteAgent(id: string) {
  const [row] = await db.select().from(agents).where(eq(agents.id, id));
  if (!row) throw notFound("Agent");
  if (row.builtin) throw new AppError("Built-in agents cannot be deleted (disable them instead)", 409);
  await db.delete(agents).where(eq(agents.id, id));
}

export async function listRuns(agentId?: string) {
  const q = db.select().from(agentRuns).orderBy(desc(agentRuns.createdAt)).limit(30);
  return agentId ? q.where(eq(agentRuns.agentId, agentId)) : q;
}
