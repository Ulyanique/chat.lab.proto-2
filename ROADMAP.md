# Roadmap

Legend: ✅ done · 🟡 partial · ⬜ not started

## Phase 1 — Foundation
✅ typed API gateway, event bus, config, DB schema, base UI, monitoring · 🟡 SQLite (prototype uses PostgreSQL) · 🟡 monorepo split (modular `src/modules`, single app)

## Phase 2 — Local AI
✅ ModelProvider interface, Ollama / OpenAI-compatible (LM Studio, llama.cpp) adapters, Model Manager, streaming chat, history · 🟡 llama.cpp / Transformers native process management

## Phase 3 — Memory
✅ schema, short-term (context), long-term, memory worker, rule-based + optional LLM extraction, search, UI

## Phase 4 — Knowledge
✅ import (TXT/MD/PDF/DOCX/HTML/JSON/CSV/code), embeddings adapter, vector index (in-process), hybrid search, RAG with sources · ⬜ related-documents search, knowledge graph

## Phase 5 — Learning
✅ feedback, experience analyzer, dataset builder (versioned, filtered, split), evaluation + guarded promotion, rollback · 🟡 fine-tuning is prepared (JSONL + trainer config), execution is external

## Phase 6 — Agents
✅ agent engine/registry, tool system, permissions, audit, run history, custom agents · ⬜ plugin manager (manifest loading, enable/disable, compatibility checks) · ⬜ LLM-driven tool planning

## Phase 7 — Autonomous runtime
✅ scheduler, priorities, queue, retries, crash recovery, resource-based pausing, backups · ⬜ Windows autostart (NSSM / Task Scheduler / pm2-windows-service), separate worker processes · ⬜ backup restore UI

## Phase 8 — Expansion
⬜ multimodality, voice, local speech recognition, visual module editor

## Next steps (suggested order)
1. Move the scheduler into a separate worker process and add a Windows service wrapper.
2. Plugin manager (`plugins/*/manifest.json`, permissions, versioning).
3. pgvector / sqlite-vec for large knowledge bases.
4. LLM-assisted query rewriting and tool planning using the `rewrite` / `fast` tasks.
