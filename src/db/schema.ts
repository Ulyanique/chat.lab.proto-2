import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/** Key/value settings (config module). */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Chat Engine */
export const conversations = pgTable("conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull().default("New chat"),
  agentId: text("agent_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type MessageMeta = {
  model?: string;
  provider?: string;
  tokens?: number;
  tokensPerSec?: number;
  durationMs?: number;
  aborted?: boolean;
  error?: string;
  sources?: { documentId: string; title: string; chunkIndex: number; score: number; snippet: string }[];
  memory?: { id: string; type: string; content: string }[];
  edited?: boolean;
  skipMemoryExtraction?: boolean; // Applies to this prompt even on later retries or regenerations.
};

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // user | assistant | system
    content: text("content").notNull(),
    meta: jsonb("meta").$type<MessageMeta>().notNull().default({}),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("messages_conv_idx").on(t.conversationId, t.createdAt)],
);

/** Memory System */
export const memoryRecords = pgTable(
  "memory_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").notNull(), // episodic | semantic | procedural | profile
    content: text("content").notNull(),
    sourceIds: jsonb("source_ids").$type<string[]>().notNull().default([]),
    confidence: real("confidence").notNull().default(0.6),
    importance: real("importance").notNull().default(0.5),
    pinned: boolean("pinned").notNull().default(false),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    embedding: jsonb("embedding").$type<number[]>(),
    status: text("status").notNull().default("active"), // active | archived
    accessCount: integer("access_count").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    lastAccessedAt: timestamp("last_accessed_at"),
  },
  (t) => [index("memory_type_idx").on(t.type, t.status)],
);

/** Provenance and restart checkpoints for offline corpus imports. */
export const knowledgeImports = pgTable("knowledge_imports", {
  id: uuid("id").primaryKey().defaultRandom(),
  dumpId: text("dump_id").notNull().unique(),
  filename: text("filename").notNull(),
  fileSize: text("file_size").notNull(),
  fileMtimeMs: text("file_mtime_ms").notNull(),
  language: text("language").notNull(),
  license: text("license").notNull(),
  attribution: text("attribution").notNull(),
  sha256: text("sha256"),
  status: text("status").notNull().default("running"), // running | paused | completed | failed
  lastPageId: text("last_page_id"),
  importedPages: integer("imported_pages").notNull().default(0),
  skippedPages: integer("skipped_pages").notNull().default(0),
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Knowledge Base (separate from personal memory) */
export const documents = pgTable("documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  filename: text("filename"),
  mime: text("mime"),
  size: integer("size").notNull().default(0),
  content: text("content").notNull().default(""),
  rawContent: text("raw_content"),
  sourceUrl: text("source_url"),
  sourceKind: text("source_kind").notNull().default("upload"),
  sourceImportId: uuid("source_import_id").references(() => knowledgeImports.id, { onDelete: "cascade" }),
  sourcePageId: text("source_page_id"),
  revisionId: text("revision_id"),
  revisionTimestamp: text("revision_timestamp"),
  license: text("license"),
  attribution: text("attribution"),
  status: text("status").notNull().default("pending"), // pending | indexing | indexed | error
  error: text("error"),
  chunkCount: integer("chunk_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("documents_wiki_revision_uq").on(t.sourceImportId, t.revisionId)]);

/** Provenance-backed article-to-article links; these are references, not asserted facts. */
export const knowledgeRelations = pgTable(
  "knowledge_relations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    predicate: text("predicate").notNull().default("links_to"),
    object: text("object").notNull(),
    evidence: text("evidence").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("knowledge_rel_subject_idx").on(t.subject), index("knowledge_rel_object_idx").on(t.object)],
);

export const chunks = pgTable(
  "chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    content: text("content").notNull(),
    embedding: jsonb("embedding").$type<number[]>(),
  },
  (t) => [index("chunks_doc_idx").on(t.documentId, t.idx)],
);

/** Learning Engine */
export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    rating: integer("rating").notNull(), // 1 | -1
    correction: text("correction"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("feedback_message_uq").on(t.messageId)],
);

export type DatasetPair = { prompt: string; response: string; source: "positive" | "correction"; messageId: string };

export const datasets = pgTable("datasets", {
  id: uuid("id").primaryKey().defaultRandom(),
  version: integer("version").notNull(),
  name: text("name").notNull(),
  train: jsonb("train").$type<DatasetPair[]>().notNull().default([]),
  validation: jsonb("validation").$type<DatasetPair[]>().notNull().default([]),
  stats: jsonb("stats").$type<Record<string, number>>().notNull().default({}),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const evalRuns = pgTable("eval_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  modelId: text("model_id").notNull(),
  provider: text("provider").notNull(),
  score: real("score").notNull(),
  latencyMs: integer("latency_ms").notNull().default(0),
  tokensPerSec: real("tokens_per_sec").notNull().default(0),
  details: jsonb("details").$type<Record<string, unknown>[]>().notNull().default([]),
  verdict: text("verdict").notNull().default("none"), // none | better | worse | promoted
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const trainingRuns = pgTable("training_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  datasetId: uuid("dataset_id").references(() => datasets.id, { onDelete: "set null" }),
  baseModel: text("base_model").notNull(),
  method: text("method").notNull().default("qlora"),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").notNull().default("prepared"), // prepared | running | completed | failed
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Model Manager: user-registered models (discovered ones come from providers) */
export const customModels = pgTable("custom_models", {
  id: text("id").primaryKey(),
  provider: text("provider").notNull(),
  name: text("name").notNull(),
  kind: text("kind").notNull().default("chat"), // chat | embedding
  contextWindow: integer("context_window").notNull().default(4096),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Scheduler job queue */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").notNull(),
    priority: integer("priority").notNull().default(5), // 1 highest .. 7 lowest
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("queued"), // queued | running | done | failed | cancelled
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    dedupeKey: text("dedupe_key"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    error: text("error"),
    runAfter: timestamp("run_after").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    startedAt: timestamp("started_at"),
    finishedAt: timestamp("finished_at"),
  },
  (t) => [uniqueIndex("jobs_dedupe_uq").on(t.dedupeKey), index("jobs_status_idx").on(t.status, t.priority)],
);

/** Event bus log */
export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("handled"), // handled | failed
    error: text("error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("events_created_idx").on(t.createdAt)],
);

/** Agents */
export const agents = pgTable("agents", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  systemPrompt: text("system_prompt").notNull().default(""),
  tools: jsonb("tools").$type<string[]>().notNull().default([]),
  modelTask: text("model_task").notNull().default("chat"),
  maxSteps: integer("max_steps").notNull().default(4),
  builtin: boolean("builtin").notNull().default(false),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type AgentStep = {
  kind: "tool" | "model" | "note";
  name: string;
  input?: unknown;
  output?: unknown;
  ok: boolean;
  ms: number;
};

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agentId: text("agent_id").notNull(),
    task: text("task").notNull(),
    status: text("status").notNull().default("running"), // running | completed | failed
    steps: jsonb("steps").$type<AgentStep[]>().notNull().default([]),
    result: text("result"),
    error: text("error"),
    modelId: text("model_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    finishedAt: timestamp("finished_at"),
  },
  (t) => [index("agent_runs_agent_idx").on(t.agentId, t.createdAt)],
);

/** Security audit log for tools / agents / file system access */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    target: text("target"),
    ok: boolean("ok").notNull().default(true),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt)],
);
