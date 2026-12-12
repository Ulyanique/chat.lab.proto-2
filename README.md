# LOCAL AI CORE

Local-first, modular personal AI platform: chat, long-term memory, knowledge base (RAG), learning loop, agents, tools and a background runtime — all running on your own machine.

> This repository is the **working prototype** built in the Arena sandbox. It is a single Next.js app (App Router) + PostgreSQL (Drizzle ORM) with strict module boundaries, so each module can later be lifted into the target monorepo layout from the specification (`packages/`, `modules/`, `services/`, `adapters/`). See `ARCHITECTURE.md` for the mapping and `ROADMAP.md` for what is and is not implemented.

## Run locally

Tested with Node.js 22, npm and PostgreSQL 16. Start PostgreSQL and create a database you own (e.g. `app_db`).

```bash
npm ci
cp .env.example .env
# Set DATABASE_URL in .env to point to your local database.
npm run db:push                      # review schema changes before accepting
npm run dev -- --hostname localhost  # http://localhost:3000
```

Use the root `.env` or an exported `DATABASE_URL` for **both** Drizzle Kit and Next.js. Don't override the database in Next-only files like `.env.local`. A successful `GET /api/health` returns `200 {"ok":true}`. A `503` means the database connection or core startup failed; check the URL and schema first.

For a production build use `npm run build` and `npm start -- --hostname localhost`. For development behind a trusted proxy, set `DEV_ORIGIN_HOST` to its exact hostname and run `npm run dev -- --hostname 0.0.0.0`. This allows Next.js dev assets and hot reload, **not** access control.

## Knowledge prototype: Wikipedia article graph

The first knowledge-growth slice builds an inspectable **article-link graph**, not a fact engine. Save an article page from `https://*.wikipedia.org/wiki/...` as HTML and upload it in **Knowledge**. The importer keeps the canonical source URL and records up to 500 deduplicated article links with their visible link text. Search an article title in **Article link graph** to inspect direct incoming/outgoing references and open the source.

For a small offline MediaWiki XML `pages-articles` dump, there is also a resumable CLI importer. First review the dump's license/attribution requirements, use a dedicated dump ID, and test with a page limit:

```bash
npm run db:push
npm run wiki:import -- --file ./enwiki-sample.xml \
  --dump-id enwiki-20261201-sample --language en \
  --license "CC BY-SA 4.0 / GFDL" \
  --attribution "Wikipedia contributors; see source revisions" --max-pages 100
```

The importer stores each page's latest revision ID and timestamp, normalized text for search, the raw wikitext for provenance, source URL, license/attribution, link edges and a restart checkpoint. Re-run the exact command **without** `--max-pages` to continue. The file must be uncompressed XML; decompress `.bz2` externally first. Resuming re-reads earlier XML and skips through the last committed page ID. Once a full import completes, its SHA-256 is recorded. Keep the dump ID and file unchanged when resuming. Re-running a completed import also performs a one-time normalize/re-index upgrade for any pages from the earlier raw-Wikitext-only version.

The deterministic Wikitext projection has a small synthetic regression set: run `npm run wiki:evaluate`. This checks eight hand-authored cases, not fidelity on real Wikipedia. It removes unknown templates (including infoboxes), preserves literal `<nowiki>` regions, and retains raw wikitext separately; review search results before trusting coverage.

These are early ingestion tools, not a complete knowledge engine: they do not crawl Wikipedia or the Wayback Machine, import page histories, resolve facts/contradictions, traverse multi-hop graph paths, or process images/audio/video. Graph edges mean only “this page links to that page.” Saved HTML import keeps extracted text and canonical URL, not an immutable copy of the original HTTP response. See [Knowledge architecture](KNOWLEDGE_ARCHITECTURE.md) for the stages and current limits.

## Model setup

Without any LLM the app runs with a **built-in extractive responder** (it quotes memory/knowledge; it is not a language model). To get real answers:

1. Install [Ollama](https://ollama.com) and run `ollama pull llama3.2:3b` (fits 8 GB RAM / RTX 3050 as a 4-bit model).
2. Open **Models**, select the model, press *Load*, then assign it to the *Chat* task.
   LM Studio and llama.cpp (`llama-server`) work through their OpenAI-compatible endpoints (set URLs in Settings).

## What works

| Area | Status |
|---|---|
| Chat: multiple conversations, SSE streaming, stop, edit, regenerate, attachments, Markdown + code copy | ✅ |
| Context Manager: budgeted history + profile + memory + RAG sources per request | ✅ |
| Model Manager: providers (Ollama, LM Studio, llama.cpp, built-in), per-task bindings, load/unload, rollback | ✅ |
| Memory: 4 types, rule-based (+ optional LLM) extraction, dedupe, contradiction handling, forgetting, edit/pin/delete, policy | ✅ |
| Knowledge: document import/RAG, Wikipedia HTML graph, resumable XML dump prototype with page/revision/license provenance | 🟡 |
| Learning: feedback, analysis, versioned datasets, evaluation + guarded promotion, rollback, fine-tune *preparation* | ✅ (training itself is external) |
| Agents + Tools: registry, permissions, sandboxed files, audit log, run history, custom agents | ✅ |
| Runtime: event bus, prioritised job queue, crash recovery, resource-aware pausing, monitoring, backups | ✅ |
| Windows autostart / process manager, plugin manager, multimodal, voice | ❌ see ROADMAP |

## Checks

Run `npm run lint`, `npm run typecheck` and `npm run wiki:evaluate` (a small, synthetic, exact-output Wikitext regression corpus). The integration tests use a **separate**, freshly initialized PostgreSQL database and the built-in responder. They don't require a dev server or local LLM. Create a disposable `app_test` database, then run:

```bash
export TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/app_test'
DATABASE_URL="$TEST_DATABASE_URL" npm run db:push
npm test
```

## Privacy

- This is a single-user app without authentication. Keep it on a trusted machine. The database and `data/` live on the **server**, not in the browser. Use only trusted model endpoints; they default to localhost.
- **Memory off** disables recall and automatic extraction for that turn. The prompt remains in chat history and backups. Turning memory back on and regenerating the reply does not opt the original prompt into extraction.
- The default `data/` directory (including backups, logs, datasets and the tool workspace) and local `.env` files are ignored by Git. If you change `DATA_DIR`, keep it outside the repository or add it to `.gitignore`.
