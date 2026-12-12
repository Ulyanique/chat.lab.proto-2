# Roadmap

Legend: ✅ done · 🟡 partial · ⬜ not started

## Phase 1 — Foundation
✅ typed API gateway, event bus, config, DB schema, base UI, monitoring · 🟡 SQLite (prototype uses PostgreSQL) · 🟡 monorepo split (modular `src/modules`, single app)

## Phase 2 — Local AI
✅ ModelProvider interface, Ollama / OpenAI-compatible (LM Studio, llama.cpp) adapters, Model Manager, streaming chat, history · 🟡 llama.cpp / Transformers native process management

## Phase 3 — Memory
✅ schema, short-term (context), long-term, memory worker, rule-based + optional LLM extraction, search, UI

## Phase 4 — Knowledge
✅ import (TXT/MD/PDF/DOCX/HTML/JSON/CSV/code), embeddings adapter, vector index (in-process), hybrid search, RAG with sources · 🟡 Wikipedia saved-page prototype: canonical source URL + direct article-link graph with anchor evidence · ⬜ full corpus ingestion, revision/license provenance, claims and typed relations, multi-hop graph queries, contradiction review

See [`KNOWLEDGE_ARCHITECTURE.md`](KNOWLEDGE_ARCHITECTURE.md) for scope and acceptance gates. The prototype's `links_to` edges are navigation references, not verified claims.

## Phase 5 — Learning
✅ feedback, experience analyzer, dataset builder (versioned, filtered, split), evaluation + guarded promotion, rollback · 🟡 fine-tuning is prepared (JSONL + trainer config), execution is external

## Phase 6 — Agents
✅ agent engine/registry, tool system, permissions, audit, run history, custom agents · ⬜ plugin manager (manifest loading, enable/disable, compatibility checks) · ⬜ LLM-driven tool planning

## Phase 7 — Autonomous runtime
✅ scheduler, priorities, queue, retries, crash recovery, resource-based pausing, backups · ⬜ Windows autostart (NSSM / Task Scheduler / pm2-windows-service), separate worker processes · ⬜ backup restore UI

## Phase 8 — Expansion
⬜ multimodality, voice, local speech recognition, visual module editor

## Next steps (suggested order)
1. Make the Wikipedia HTML link-graph slice reproducible and evaluated; add a bounded offline sample and provenance tests.
2. Add a resumable, license-aware corpus importer for an explicitly selected Wikipedia dump; record dump/revision identity and attribution.
3. Add document/version provenance for Wayback snapshots before any bulk archive ingestion; enforce per-host rate limits and source allowlists.
4. Introduce typed claims with exact evidence spans and review states; keep extracted hypotheses separate from accepted facts, and test conflicts against a small gold set.
5. Add graph traversal and entity resolution, then multimodal adapters (OCR/ASR/table extraction) that emit the same provenance-bearing document/claim records.
6. Scale retrieval with pgvector / sqlite-vec; move the scheduler into a separate worker process and add a Windows service wrapper.

Do not auto-train model weights from unreviewed ingested pages. First make source ingestion, citations, reproducible evaluations and user corrections reliable; treat model fine-tuning as a later, separately evaluated feature.
