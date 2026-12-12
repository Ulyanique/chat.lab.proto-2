# LOCAL AI CORE

Local-first, modular personal AI platform: chat, long-term memory, knowledge base (RAG), learning loop, agents, tools and a background runtime — all running on your own machine.

> This repository is the **working prototype** built in the Arena sandbox. It is a single Next.js app (App Router) + PostgreSQL (Drizzle ORM) with strict module boundaries, so each module can later be lifted into the target monorepo layout from the specification (`packages/`, `modules/`, `services/`, `adapters/`). See `ARCHITECTURE.md` for the mapping and `ROADMAP.md` for what is and is not implemented.

## Run

```bash
cp .env.example .env        # DATABASE_URL etc.
npm install
npx drizzle-kit push        # create tables
npm run build && npm start  # http://localhost:3000
```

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
| Knowledge: TXT/MD/PDF/DOCX/HTML/JSON/CSV/code import, chunking, embeddings, hybrid search, citations | ✅ |
| Learning: feedback, analysis, versioned datasets, evaluation + guarded promotion, rollback, fine-tune *preparation* | ✅ (training itself is external) |
| Agents + Tools: registry, permissions, sandboxed files, audit log, run history, custom agents | ✅ |
| Runtime: event bus, prioritised job queue, crash recovery, resource-aware pausing, monitoring, backups | ✅ |
| Windows autostart / process manager, plugin manager, multimodal, voice | ❌ see ROADMAP |

## Privacy

All data stays in the local PostgreSQL database and `data/`. No cloud AI service is required or called. Provider URLs default to localhost.
