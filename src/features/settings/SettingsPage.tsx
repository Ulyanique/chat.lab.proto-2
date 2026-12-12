"use client";

import { useEffect, useState } from "react";
import { api, useApi } from "@/lib/api";
import { Button, ErrorNote, Field, Page, PageBody, PageHeader, Section, Toggle, cx, inputCls } from "@/components/ui";

interface S {
  providers: { ollamaUrl: string; lmstudioUrl: string; llamacppUrl: string };
  knowledge: { enabled: boolean; topK: number; chunkSize: number; chunkOverlap: number };
  memory: { retrieveLimit: number; forgetAfterDays: number };
  runtime: { pauseBackgroundDuringChat: boolean; minFreeRamMb: number };
  security: { allowFsWrite: boolean };
  profile: { name: string; language: "auto" | "ru" | "en"; instructions: string };
}

export function SettingsPage() {
  const { data, error, reload } = useApi<S>("/api/settings");
  const [s, setS] = useState<S | null>(null);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (data && !s) setS(data);
  }, [data, s]);

  if (!s) return <Page><PageHeader title="Settings" /><PageBody><ErrorNote error={error} /></PageBody></Page>;
  const set = <K extends keyof S>(k: K, v: Partial<S[K]>) => {
    setSaved(false);
    setS({ ...s, [k]: { ...s[k], ...v } });
  };

  const save = async () => {
    setErr(null);
    try {
      await api("/api/settings", { method: "PUT", body: s });
      await reload();
      setSaved(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    }
  };

  return (
    <Page>
      <PageHeader title="Settings" subtitle="Stored in the local database. Secrets are never kept in source code." actions={<><span className="text-xs text-ok">{saved && "Saved"}</span><Button variant="primary" onClick={() => void save()}>Save changes</Button></>} />
      <PageBody>
        <ErrorNote error={err} />
        <Section title="Profile & behaviour">
          <div className="grid gap-4 p-4 md:grid-cols-2">
            <Field label="Your name"><input className={inputCls} value={s.profile.name} onChange={(e) => set("profile", { name: e.target.value })} /></Field>
            <Field label="Answer language">
              <select className={inputCls} value={s.profile.language} onChange={(e) => set("profile", { language: e.target.value as S["profile"]["language"] })}>
                <option value="auto">Same as the question</option><option value="ru">Русский</option><option value="en">English</option>
              </select>
            </Field>
            <div className="md:col-span-2"><Field label="Custom instructions" hint="Added to every request's system prompt."><textarea className={cx(inputCls, "min-h-20")} value={s.profile.instructions} onChange={(e) => set("profile", { instructions: e.target.value })} /></Field></div>
          </div>
        </Section>

        <Section title="Local runtimes" hint="All endpoints should stay on localhost.">
          <div className="grid gap-4 p-4 md:grid-cols-3">
            <Field label="Ollama"><input className={inputCls} value={s.providers.ollamaUrl} onChange={(e) => set("providers", { ollamaUrl: e.target.value })} /></Field>
            <Field label="LM Studio (OpenAI API)"><input className={inputCls} value={s.providers.lmstudioUrl} onChange={(e) => set("providers", { lmstudioUrl: e.target.value })} /></Field>
            <Field label="llama.cpp server (OpenAI API)"><input className={inputCls} value={s.providers.llamacppUrl} onChange={(e) => set("providers", { llamacppUrl: e.target.value })} /></Field>
          </div>
        </Section>

        <div className="grid gap-6 md:grid-cols-2">
          <Section title="Knowledge (RAG)">
            <div className="space-y-3 p-4">
              <Toggle checked={s.knowledge.enabled} onChange={(v) => set("knowledge", { enabled: v })} label="Use knowledge base in chat" />
              <div className="grid grid-cols-3 gap-3">
                <Field label="Top-K"><input type="number" className={inputCls} value={s.knowledge.topK} onChange={(e) => set("knowledge", { topK: Number(e.target.value) })} /></Field>
                <Field label="Chunk size"><input type="number" className={inputCls} value={s.knowledge.chunkSize} onChange={(e) => set("knowledge", { chunkSize: Number(e.target.value) })} /></Field>
                <Field label="Overlap"><input type="number" className={inputCls} value={s.knowledge.chunkOverlap} onChange={(e) => set("knowledge", { chunkOverlap: Number(e.target.value) })} /></Field>
              </div>
              <p className="text-[11px] text-muted">Chunk settings apply on the next (re)indexing.</p>
            </div>
          </Section>

          <Section title="Memory retrieval">
            <div className="grid grid-cols-2 gap-3 p-4">
              <Field label="Records per request"><input type="number" className={inputCls} value={s.memory.retrieveLimit} onChange={(e) => set("memory", { retrieveLimit: Number(e.target.value) })} /></Field>
              <Field label="Forget after (days)"><input type="number" className={inputCls} value={s.memory.forgetAfterDays} onChange={(e) => set("memory", { forgetAfterDays: Number(e.target.value) })} /></Field>
            </div>
          </Section>

          <Section title="Resources">
            <div className="space-y-3 p-4">
              <Toggle checked={s.runtime.pauseBackgroundDuringChat} onChange={(v) => set("runtime", { pauseBackgroundDuringChat: v })} label="Pause background jobs while generating" hint="User requests always take priority." />
              <Field label="Pause background jobs when free RAM is below (MB)"><input type="number" className={inputCls} value={s.runtime.minFreeRamMb} onChange={(e) => set("runtime", { minFreeRamMb: Number(e.target.value) })} /></Field>
            </div>
          </Section>

          <Section title="Security">
            <div className="space-y-3 p-4">
              <Toggle checked={s.security.allowFsWrite} onChange={(v) => set("security", { allowFsWrite: v })} label="Allow tools to write files" hint="Writes are confined to data/workspace, need explicit confirmation and are audited." />
              <p className="text-[11px] text-muted">The API listens on localhost only by default. Agents have no shell access.</p>
            </div>
          </Section>
        </div>
      </PageBody>
    </Page>
  );
}
