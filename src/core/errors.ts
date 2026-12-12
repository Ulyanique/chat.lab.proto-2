import { createLogger } from "./logger";

const log = createLogger("api");

/** Centralized application error with an HTTP status. */
export class AppError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code = "bad_request",
  ) {
    super(message);
  }
}

export const notFound = (what = "Resource") => new AppError(`${what} not found`, 404, "not_found");

type Ctx = { params: Promise<Record<string, string>> };

/**
 * Wraps a route handler: boots the runtime lazily, parses params and maps every
 * thrown error to a uniform JSON response.
 */
export function route<P extends Record<string, string> = Record<string, string>>(
  handler: (req: Request, params: P) => Promise<Response | unknown>,
) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    try {
      const { ensureRuntime } = await import("./runtime");
      await ensureRuntime();
      const params = (ctx?.params ? await ctx.params : {}) as P;
      const out = await handler(req, params);
      if (out instanceof Response) return out;
      return Response.json(out ?? { ok: true });
    } catch (e) {
      if (e instanceof AppError) {
        return Response.json({ error: { code: e.code, message: e.message } }, { status: e.status });
      }
      log.error("Unhandled route error", e);
      return Response.json(
        { error: { code: "internal", message: e instanceof Error ? e.message : "Internal error" } },
        { status: 500 },
      );
    }
  };
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new AppError("Invalid JSON body");
  }
}
