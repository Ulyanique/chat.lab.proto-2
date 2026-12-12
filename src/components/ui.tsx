"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export const inputCls =
  "w-full bg-bg border border-line rounded-sm px-2.5 py-1.5 text-[13px] text-fg placeholder:text-muted/70 outline-none focus:border-accent/70 disabled:opacity-50";

export function Button({
  variant = "default",
  size = "md",
  className,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "primary" | "ghost" | "danger"; size?: "sm" | "md" }) {
  return (
    <button
      {...p}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-sm border text-[13px] transition-colors disabled:opacity-40 disabled:pointer-events-none",
        size === "sm" ? "px-2 py-1 text-xs" : "px-3 py-1.5",
        variant === "primary" && "bg-accent border-accent text-white hover:brightness-110",
        variant === "default" && "bg-surface-2 border-line text-fg hover:border-muted/50",
        variant === "ghost" && "border-transparent text-muted hover:text-fg hover:bg-surface-2",
        variant === "danger" && "border-line text-err hover:border-err/60 bg-surface-2",
        className,
      )}
    />
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
      <div>
        <h1 className="text-[15px] font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-2">{actions}</div>
    </div>
  );
}

export function Page({ children }: { children: ReactNode }) {
  return <div className="flex h-full min-h-0 flex-col">{children}</div>;
}

export function PageBody({ children }: { children: ReactNode }) {
  return <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5"><div className="mx-auto max-w-5xl space-y-6">{children}</div></div>;
}

export function Section({ title, hint, actions, children }: { title: string; hint?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-muted/80">{hint}</p>}
        </div>
        {actions}
      </div>
      <div className="rounded-md border border-line bg-surface">{children}</div>
    </section>
  );
}

export function Tone({ tone, children }: { tone: "ok" | "warn" | "err" | "muted" | "accent"; children: ReactNode }) {
  const c = { ok: "text-ok", warn: "text-warn", err: "text-err", muted: "text-muted", accent: "text-accent" }[tone];
  return <span className={cx("inline-flex items-center gap-1.5 text-xs", c)}>{children}</span>;
}

export function Dot({ tone }: { tone: "ok" | "warn" | "err" | "muted" | "accent" }) {
  const c = { ok: "bg-ok", warn: "bg-warn", err: "bg-err", muted: "bg-muted/60", accent: "bg-accent" }[tone];
  return <span className={cx("inline-block h-1.5 w-1.5 rounded-full", c)} />;
}

export function Badge({ children, tone = "muted" }: { children: ReactNode; tone?: "ok" | "warn" | "err" | "muted" | "accent" }) {
  const c = {
    ok: "text-ok border-ok/30",
    warn: "text-warn border-warn/30",
    err: "text-err border-err/30",
    muted: "text-muted border-line",
    accent: "text-accent border-accent/30",
  }[tone];
  return <span className={cx("inline-block rounded-sm border px-1.5 py-px text-[11px] leading-4", c)}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-8 text-center text-xs text-muted">{children}</div>;
}

export function ErrorNote({ error }: { error?: string | null }) {
  if (!error) return null;
  return <div className="rounded-sm border border-err/40 bg-err/10 px-3 py-2 text-xs text-err">{error}</div>;
}

export function Meter({ value, max = 100, label, detail, tone }: { value: number; max?: number; label: string; detail?: string; tone?: "ok" | "warn" | "err" }) {
  const pct = Math.min(100, Math.max(0, (value / max) * 100));
  const t = tone ?? (pct > 90 ? "err" : pct > 75 ? "warn" : "ok");
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="text-muted">{label}</span>
        <span className="tabular-nums">{detail ?? `${pct.toFixed(0)}%`}</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-line">
        <div className={cx("h-full", t === "ok" ? "bg-accent" : t === "warn" ? "bg-warn" : "bg-err")} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Sparkline({ values, max = 100, height = 28 }: { values: (number | null)[]; max?: number; height?: number }) {
  const pts = values.filter((v): v is number => v !== null);
  if (pts.length < 2) return <div style={{ height }} />;
  const w = 100;
  const path = pts.map((v, i) => `${i === 0 ? "M" : "L"}${((i / (pts.length - 1)) * w).toFixed(1)},${(height - (Math.min(v, max) / max) * (height - 2) - 1).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
      <path d={path} fill="none" stroke="var(--color-accent)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-muted/70">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-[13px]">
      <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-[#5b8def]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <span className="block text-[11px] text-muted">{hint}</span>}
      </span>
    </label>
  );
}
