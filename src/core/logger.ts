import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

const runtimeDir = process.env.DATA_DIR || "data";
export const DATA_DIR = path.resolve(/* turbopackIgnore: true */ runtimeDir);
const LOG_FILE = path.join(DATA_DIR, "logs", "core.log");

type Level = "debug" | "info" | "warn" | "error";

let dirReady: Promise<unknown> | null = null;

async function writeFileLog(line: string) {
  try {
    dirReady ??= mkdir(path.dirname(LOG_FILE), { recursive: true });
    await dirReady;
    await appendFile(LOG_FILE, line + "\n");
  } catch {
    // File logging is best-effort; never break the core because of it.
  }
}

function log(level: Level, scope: string, message: string, extra?: unknown) {
  const line = `${new Date().toISOString()} ${level.toUpperCase()} [${scope}] ${message}${
    extra !== undefined ? " " + safeStringify(extra) : ""
  }`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else if (level === "info") console.log(line);
  void writeFileLog(line);
}

function safeStringify(v: unknown) {
  if (v instanceof Error) return v.message;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export function createLogger(scope: string) {
  return {
    debug: (m: string, e?: unknown) => log("debug", scope, m, e),
    info: (m: string, e?: unknown) => log("info", scope, m, e),
    warn: (m: string, e?: unknown) => log("warn", scope, m, e),
    error: (m: string, e?: unknown) => log("error", scope, m, e),
  };
}
