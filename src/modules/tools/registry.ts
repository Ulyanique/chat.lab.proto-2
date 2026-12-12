import os from "node:os";
import path from "node:path";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { db } from "@/db";
import { auditLog } from "@/db/schema";
import { getSettings } from "@/core/config";
import { AppError } from "@/core/errors";
import { DATA_DIR } from "@/core/logger";
import { searchKnowledge } from "@/modules/knowledge/service";
import { saveMemory, searchMemory, type MemoryType } from "@/modules/memory/service";
import { calculate } from "./calculator";

export interface JsonSchema {
  type: "object";
  properties: Record<string, { type: "string" | "number" | "boolean"; description?: string }>;
  required?: string[];
}

export interface ToolDef {
  id: string;
  name: string;
  description: string;
  schema: JsonSchema;
  /** Permissions the tool needs, e.g. fs.read. Shown in the UI and written to the audit log. */
  permissions: string[];
  dangerous?: boolean;
  run(input: Record<string, unknown>): Promise<unknown>;
}

export const WORKSPACE = path.join(DATA_DIR, "workspace");

/** Resolves a user-supplied path inside the sandbox; throws on any escape attempt. */
function safePath(p: unknown): string {
  const rel = String(p ?? ".");
  const full = path.resolve(WORKSPACE, rel);
  if (full !== WORKSPACE && !full.startsWith(WORKSPACE + path.sep)) {
    throw new AppError("Path is outside the workspace sandbox", 403, "forbidden");
  }
  return full;
}

const str = (v: unknown, name: string) => {
  if (typeof v !== "string" || !v.trim()) throw new AppError(`'${name}' must be a non-empty string`);
  return v;
};

const TOOLS: ToolDef[] = [
  {
    id: "calculator",
    name: "Calculator",
    description: "Evaluates an arithmetic expression (+ - * / ^ % parentheses, sqrt, sin, cos, log...).",
    schema: { type: "object", properties: { expression: { type: "string", description: "e.g. (12+3)*4" } }, required: ["expression"] },
    permissions: [],
    run: async (i) => ({ expression: str(i.expression, "expression"), result: calculate(String(i.expression)) }),
  },
  {
    id: "time.now",
    name: "Current time",
    description: "Returns the current local date and time.",
    schema: { type: "object", properties: {} },
    permissions: [],
    run: async () => ({ iso: new Date().toISOString(), local: new Date().toString() }),
  },
  {
    id: "system.info",
    name: "System info",
    description: "Returns CPU, RAM and OS information about the host.",
    schema: { type: "object", properties: {} },
    permissions: ["system.read"],
    run: async () => ({
      platform: os.platform(),
      arch: os.arch(),
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      ramTotalMb: Math.round(os.totalmem() / 1048576),
      ramFreeMb: Math.round(os.freemem() / 1048576),
      uptimeHours: Math.round((os.uptime() / 3600) * 10) / 10,
    }),
  },
  {
    id: "knowledge.search",
    name: "Knowledge search",
    description: "Searches the local knowledge base (documents) and returns excerpts with sources.",
    schema: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" } }, required: ["query"] },
    permissions: ["knowledge.read"],
    run: async (i) => {
      const hits = await searchKnowledge(str(i.query, "query"), Math.min(Number(i.limit) || 4, 8));
      return hits.map((h) => ({ title: h.title, score: Math.round(h.score * 100) / 100, text: h.text.slice(0, 700) }));
    },
  },
  {
    id: "memory.search",
    name: "Memory search",
    description: "Searches the user's long-term memory.",
    schema: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" } }, required: ["query"] },
    permissions: ["memory.read"],
    run: async (i) => searchMemory(str(i.query, "query"), Math.min(Number(i.limit) || 5, 10)),
  },
  {
    id: "memory.save",
    name: "Memory save",
    description: "Stores a fact in long-term memory.",
    schema: {
      type: "object",
      properties: { content: { type: "string" }, type: { type: "string", description: "semantic | procedural | profile | episodic" } },
      required: ["content"],
    },
    permissions: ["memory.write"],
    run: async (i) => {
      const type = (["semantic", "procedural", "profile", "episodic"].includes(String(i.type)) ? i.type : "semantic") as MemoryType;
      return (await saveMemory({ type, content: str(i.content, "content"), importance: 0.6, tags: ["tool"] })) ?? { skipped: "duplicate or disabled" };
    },
  },
  {
    id: "files.list",
    name: "List files",
    description: "Lists files in the sandboxed workspace directory (data/workspace).",
    schema: { type: "object", properties: { path: { type: "string" } } },
    permissions: ["fs.read"],
    run: async (i) => {
      await mkdir(WORKSPACE, { recursive: true });
      const dir = safePath(i.path ?? ".");
      const entries = await readdir(dir, { withFileTypes: true });
      return entries.slice(0, 200).map((e) => ({ name: e.name, type: e.isDirectory() ? "dir" : "file" }));
    },
  },
  {
    id: "files.read",
    name: "Read file",
    description: "Reads a text file (max 200 KB) from the sandboxed workspace.",
    schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    permissions: ["fs.read"],
    run: async (i) => {
      await mkdir(WORKSPACE, { recursive: true });
      const file = safePath(str(i.path, "path"));
      const st = await stat(file);
      if (!st.isFile() || st.size > 200_000) throw new AppError("Not a file or larger than 200 KB");
      return { path: i.path, content: await readFile(file, "utf8") };
    },
  },
  {
    id: "files.write",
    name: "Write file",
    description: "Writes a text file into the sandboxed workspace. Dangerous: requires confirm=true and the 'allow file writes' setting.",
    schema: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" }, confirm: { type: "boolean", description: "must be true" } },
      required: ["path", "content", "confirm"],
    },
    permissions: ["fs.write"],
    dangerous: true,
    run: async (i) => {
      const s = await getSettings();
      if (!s.security.allowFsWrite) throw new AppError("File writes are disabled in Settings → Security", 403, "forbidden");
      if (i.confirm !== true) throw new AppError("Dangerous operation requires confirm=true", 403, "confirmation_required");
      const content = String(i.content ?? "");
      if (content.length > 200_000) throw new AppError("Content too large");
      await mkdir(WORKSPACE, { recursive: true });
      const file = safePath(str(i.path, "path"));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content, "utf8");
      return { written: i.path, bytes: Buffer.byteLength(content) };
    },
  },
];

export const listTools = () => TOOLS.map(({ run: _run, ...t }) => (void _run, t));
export const getTool = (id: string) => TOOLS.find((t) => t.id === id);

function validate(tool: ToolDef, input: Record<string, unknown>) {
  for (const key of tool.schema.required ?? []) {
    if (input[key] === undefined || input[key] === null || input[key] === "") {
      throw new AppError(`Missing required parameter '${key}' for ${tool.id}`);
    }
  }
  for (const [k, def] of Object.entries(tool.schema.properties)) {
    if (input[k] !== undefined && typeof input[k] !== def.type) {
      throw new AppError(`Parameter '${k}' of ${tool.id} must be ${def.type}`);
    }
  }
}

/** Tool Executor: permission check -> validation -> execution -> audit log. */
export async function executeTool(
  id: string,
  input: Record<string, unknown>,
  ctx: { actor: string; allowed?: string[] },
): Promise<{ ok: boolean; output?: unknown; error?: string }> {
  const tool = getTool(id);
  let result: { ok: boolean; output?: unknown; error?: string };
  try {
    if (!tool) throw new AppError(`Unknown tool: ${id}`, 404, "not_found");
    if (ctx.allowed && !ctx.allowed.includes(id)) throw new AppError(`Tool '${id}' is not allowed for ${ctx.actor}`, 403, "forbidden");
    validate(tool, input);
    result = { ok: true, output: await tool.run(input) };
  } catch (e) {
    result = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  await db
    .insert(auditLog)
    .values({
      actor: ctx.actor,
      action: `tool:${id}`,
      target: typeof input.path === "string" ? input.path : null,
      ok: result.ok,
      detail: { permissions: tool?.permissions ?? [], error: result.error ?? null, dangerous: tool?.dangerous ?? false },
    })
    .catch(() => undefined);
  return result;
}
