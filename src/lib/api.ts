"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** Typed JSON client for the Local AI Core API. */
export async function api<T = unknown>(url: string, init: Omit<RequestInit, "body"> & { body?: unknown } = {}): Promise<T> {
  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  const res = await fetch(url, {
    ...init,
    headers: isForm || init.body === undefined ? init.headers : { "content-type": "application/json", ...init.headers },
    body: init.body === undefined ? undefined : isForm ? (init.body as FormData) : JSON.stringify(init.body),
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const j = (await res.json()) as { error?: { message?: string } };
      msg = j.error?.message ?? msg;
    } catch {
      /* not json */
    }
    throw new ApiError(msg, res.status);
  }
  return (await res.json()) as T;
}

/** Fetches `url` and optionally re-polls it. */
export function useApi<T>(url: string | null, pollMs = 0) {
  const [result, setResult] = useState<{ url: string; data: T | null; error: string | null } | null>(null);
  const refresh = useRef<(() => Promise<void>) | null>(null);
  const reload = useCallback(() => refresh.current?.() ?? Promise.resolve(), []);

  useEffect(() => {
    if (!url) return;
    let pending: AbortController | null = null;
    const load = async () => {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      try {
        const data = await api<T>(url, { signal: controller.signal });
        if (!controller.signal.aborted) setResult({ url, data, error: null });
      } catch (e) {
        if (controller.signal.aborted) return;
        const error = e instanceof Error ? e.message : "Request failed";
        setResult((prev) => ({ url, data: prev?.url === url ? prev.data : null, error }));
      } finally {
        if (pending === controller) pending = null;
      }
    };

    refresh.current = load;
    void load();
    // Polls wait for slow requests. Explicit reloads supersede them.
    const timer = pollMs ? setInterval(() => { if (!pending) void load(); }, pollMs) : undefined;
    return () => {
      clearInterval(timer);
      pending?.abort();
      refresh.current = null;
    };
  }, [url, pollMs]);

  const current = result?.url === url ? result : null;
  return { data: current?.data ?? null, error: current?.error ?? null, loading: !!url && !current, reload };
}

export function fmtBytes(n?: number | null) {
  if (!n) return "—";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`;
}

export function fmtTime(d?: string | Date | null) {
  if (!d) return "—";
  return new Date(d).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function fmtDuration(sec: number) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${sec % 60}s`;
}
