# Architecture

Principle: **the model is a replaceable compute component.** Memory, knowledge, history, tools, agents and configuration live in their own modules and never depend on a concrete model provider.

## Layers and where they live

| Spec layer | Code |
|---|---|
| Interface (Chat, Models, Memory, Knowledge, Learning, Agents, System, Settings) | `src/app/(app)/*`, `src/features/*`, `src/components/*` — UI only, talks to the API through `src/lib/api.ts` and the zustand store |
| API Gateway | `src/app/api/**` — every handler is wrapped by `route()` (`src/core/errors.ts`): lazy runtime boot, uniform errors |
| Event Bus | `src/modules/events/bus.ts` — typed `EventMap`, persisted to `events`, retries (2 attempts), per-handler idempotency guard |
| Task Scheduler | `src/modules/scheduler/scheduler.ts` — `jobs` table, priorities 1–7, `dedupeKey` idempotency, retries with backoff, crash recovery, pauses on user activity or low RAM |
| Services / health | `src/core/services.ts` (status of Core, Chat, Scheduler, Memory/Indexing/Learning/Model/Monitoring workers), `src/core/runtime.ts` (boot, wiring, graceful shutdown) |
| Config | `src/core/config.ts` (defaults + DB-backed overrides; env only for provider URLs) |
| Chat Engine / Context Manager / Prompt Engine | `src/modules/chat/*` |
| Model Router / Model Manager / Providers | `src/modules/models/*` — `ModelProvider` interface in `types.ts`; adapters in `providers/` |
| Memory | `src/modules/memory/*` |
| Knowledge (document processing, embedding adapter, RAG + source-backed article-link graph) | `src/modules/knowledge/*`; embeddings go through `embedTexts()` in the model manager; current Wikipedia slice is documented in `KNOWLEDGE_ARCHITECTURE.md` |
| Learning (feedback, analyzer, dataset builder, evaluation, fine-tune prep) | `src/modules/learning/*` |
| Tools / Agents | `src/modules/tools/*`, `src/modules/agents/*` |
| Monitoring / Backup | `src/modules/monitoring/*`, `src/modules/system/backup.ts` |
| Storage | PostgreSQL via Drizzle (`src/db/schema.ts`), files in `data/` |

## Dependency rules

* Modules never call each other for side effects; they emit events and the runtime wires reactions:
  `chat.response.generated → memory.extract job`, `knowledge.document.imported → knowledge.index job`, `learning.feedback.received → learning.analyze job`.
* Only `modules/models/manager.ts` knows concrete provider classes. Everything else asks for a *task* (`chat`, `code`, `embeddings`, …).
* Knowledge and Memory are different tables and different search paths; they only meet in the Context Manager.
* UI contains no business logic; stores call the API.

## Chat request lifecycle

1. `POST /api/chat/:id/message` → `runChat()` stores the user message, emits `chat.message.received`. On edit, `editUserMessage()` updates the prompt and removes subsequent messages in one transaction. The cutoff is compared in PostgreSQL to preserve microsecond precision.
2. Model Router picks the task (`code`/`chat`), `resolveModel` maps it to a bound model (falls back to the built-in provider if the runtime is offline).
3. Context Manager builds: system prompt (profile + memory hits + RAG excerpts) + as much recent history as fits the context window.
4. Provider streams chunks → SSE `delta` events. Client disconnect aborts generation; the partial answer is saved.
5. `chat.response.generated` → the runtime queues `memory.extract` only when `userMessageId` is present. Opted-out prompts store `meta.skipMemoryExtraction` so regeneration and already-queued jobs respect that choice. The worker rechecks the global policy and skips title-based episodic summaries for mixed-privacy conversations.

## Mapping to the target monorepo

`src/modules/<x>` → `modules/<x>`; `src/modules/models/providers/*` → `adapters/*`; `src/modules/events` → `packages/event-bus`; `src/core` → `packages/core|config|logger`; `src/db` → `packages/database` (swap Drizzle `pg-core` for `sqlite-core`; the schema uses only portable column types besides `jsonb`/`uuid`). Vectors are stored as JSON arrays and ranked in-process; replace `searchKnowledge`/`searchMemory` with sqlite-vec or pgvector behind the same functions.

## Known limitations

* The built-in embedder is feature hashing (good for keyword-ish similarity, not true semantics). Bind an embedding model (e.g. `nomic-embed-text` in Ollama) in Models → Embeddings and re-index documents.
* Agent planning is rule-based (tool selection by task patterns); the LLM only composes the final answer.
* The scheduler runs inside the API process. A separate worker process / Windows service is on the roadmap.
