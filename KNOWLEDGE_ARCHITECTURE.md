# Knowledge accumulation architecture

## Product boundary

Local AI Core is the knowledge system: source ingestion, normalization, provenance, retrieval, graph traversal, evaluation and controlled updates. Language/vision/audio models are replaceable workers for perception or language tasks; they are not the canonical store and do not get to silently promote their outputs into truth. Do not train a foundation model from scratch as a prerequisite for the product.

A useful answer should be able to show **which source passages support it**, what is directly stated versus inferred, and what remains uncertain. User corrections and repeated usage are evidence for evaluation and preference updates—not permission to rewrite facts or model weights without review.

## Current vertical slice (implemented)

- A user can supply a saved HTTPS Wikipedia article HTML page through Knowledge → Upload, or run `npm run wiki:import` on a local, uncompressed MediaWiki `pages-articles` XML dump. No remote fetching or archive crawling occurs.
- For dump imports, each main-namespace page stores its raw wikitext, source URL, latest revision ID/timestamp, declared license/attribution and source page ID. Completed imports record a SHA-256.
- Up to 500 deduplicated article links per page are recorded as `knowledge_relations` with `predicate=links_to` and visible anchor text as evidence.
- `GET /api/knowledge/graph?entity=...` and the Knowledge UI show direct incoming/outgoing links with the originating document and source URL.
- Import metadata, content batches, relation edges, indexing job and page-ID checkpoint commit atomically. A PostgreSQL advisory lock prevents simultaneous runs of the same dump ID. Restart re-reads the XML and skips through the committed page ID; changed filename/size/mtime or provenance requires a new dump ID. Completed dump IDs are idempotent.
- The index scheduler processes imported page IDs in bounded batch jobs. Deleting a source document cascades to its edges; deleting the import record cascades to its pages.

**Semantics and limits:** these edges describe page navigation, not verified facts or causal dependencies. The dump importer reads only the latest page revision in uncompressed, page-ID-ordered `pages-articles` XML; it skips non-main namespaces and wikitext over 2 million characters. Resume verifies the dump ID, filename, size, modification time and provenance metadata, then re-reads the source from the beginning. The completed file checksum is recorded, but is not precomputed on an interrupted run. Dump page text is retained as raw wikitext and a deterministic projection feeds the existing chunker: links/headings/lists/tables and a small set of display templates are normalized. Unknown templates (including infoboxes) are removed, so useful fields can be lost; `<nowiki>` content is kept literal instead of being reinterpreted as markup. The raw source is retained separately for future parsers. `npm run wiki:evaluate` scores eight synthetic fixtures, not real-corpus extraction quality. The importer does not fetch sources or ingest Wayback snapshots, preserve full page history or the exact original XML archive bytes, extract claims, resolve aliases, traverse multiple hops, or handle images/audio/video. Saved-HTML imports are not immutable HTTP snapshots. Edges without readable anchor text are ignored.

## Canonical data model (target)

1. **Source** — stable source identity, source kind, canonical URL or dump identifier, publisher/license/attribution, fetch/import time, declared publication/revision time, checksum, parser version and trust notes.
2. **Snapshot** — immutable bytes or an explicit pointer to retained content; exact revision/snapshot identity; content hash. Updates create a new snapshot rather than silently overwriting evidence.
3. **Passage** — normalized text/table/transcript span linked to a snapshot using stable offsets or modality-specific coordinates. Keep raw content and normalized representation separately where feasible.
4. **Entity** — canonical internal ID, typed label, multilingual names/aliases and resolution evidence. Do not merge names solely because their strings look similar.
5. **Claim** — subject, predicate, object/value, qualifiers (time, place, units), polarity, exact passage evidence, extractor/version, confidence, review status, and links to claims it supports or contradicts. Distinguish quotations, source assertions, system inferences and user corrections.
6. **Relation** — typed, directed edge between entities or claims with provenance. `links_to` remains a navigation relation and must not be interpreted as a factual relation.

The database is authoritative for records and provenance. Keyword/vector indexes and graph projections are rebuildable derived indexes. Personal Memory remains a separate store with its own consent and retention controls.

## Ingestion pipeline

`source selection → bounded acquisition/import → content validation → immutable source/snapshot record → modality adapter → normalized passages → entity/link/claim candidates → evidence validation and deduplication → review/evaluation → searchable indexes`

Every stage is versioned, retryable and idempotent. Preserve failures and partial results with explicit status instead of silently dropping a source. Treat source HTML, documents and model-produced text as untrusted input; never execute their scripts, instructions or embedded links. Remote acquisition, when added, needs an allowlist, size/time limits, per-host rate limits, robots/terms review and safe redirect/DNS handling.

Wikipedia is a useful broad starting corpus, not a gold standard. Import a selected, licensed dump with attribution and revision provenance; start with a small, reproducible slice. The Web Archive is much noisier: choose snapshots deliberately, deduplicate mirrors, retain timestamp and original URL, and represent temporal disagreements rather than overwriting them. Review the terms and rights for every corpus before distribution.

## Learning and reasoning loop

- Retrieve evidence first (keyword + semantic + graph neighborhood), then ask a replaceable model to synthesize a response with source references.
- Keep extraction output in a candidate/review state. Confidence is a triage signal, not truth.
- Compare contradictory claims by their source, dates, scope and evidence. Do not “resolve” a conflict just by choosing the newest or most frequent statement.
- Record user feedback as a linked correction/preference with an audit trail; allow undo and provenance review.
- Maintain a small versioned evaluation set for citation accuracy, extraction precision/recall, entity linking, conflict handling and latency. Promotion requires passing thresholds and a rollback path.
- Update knowledge/indexes continuously; only consider adapter/LoRA fine-tuning on curated, rights-cleared examples after reliable evaluations exist. Never train on private conversations or opt-out content without explicit consent.

## Staged delivery and acceptance gates

### A. Article-link prototype (current)
Acceptance: local-only HTML import, stable canonical URL, same-site link filtering, dedupe and bound, exact visible anchor evidence, transactional persistence, graph lookup, source deletion cascade, invalid/hostile page tests. No network crawler.

### B. Corpus-scale Wikipedia ingest
The initial uncompressed XML reader/checkpoint and deterministic Wikitext projection are implemented. Next add a pinned, redistributable XML fixture, real-page quality evaluation, compressed-stream support, page-count/throughput estimates, stronger content-hash verification on resume, cancellation/status UI and measured resource budgets. Test restart on a small dump and prove no duplicate pages, relations or indexing jobs before attempting a full corpus.

### C. Evidence-backed claims
Use typed assertions and exact passage references. Start with explicit structured markup (links/templates/infoboxes), then optional model-assisted candidates. Build a manually reviewed evaluation set and contradiction fixtures; never label a raw inferred edge as a fact.

### D. Archived web + multimodal
Add snapshot-aware Wayback ingestion with allowlisted acquisition and captured timestamps; image OCR, audio transcription, video keyframes/captions, tables and document adapters all produce provenance-bearing passages. Each adapter ships its own fixtures, confidence/status behavior and licensing notes.

### E. Deliberate improvement
Add entity resolution, bounded multi-hop reasoning, citation verification, correction review, user-controlled memory, versioned benchmark sets, and reversible index/model promotion. Define quality metrics before claiming the system “gets smarter.”

## Hardware/deployment fit

On an 8 GB RTX 3050 class machine, begin with disk-backed corpora, batch processing, smaller local perception/language models and resumable CPU-friendly parsers. Embeddings/graph indexes can be rebuilt. Large-scale dump parsing and foundation-model pretraining are not reasonable first milestones for that device; corpus acquisition and indexed storage will be the first operational constraints.
