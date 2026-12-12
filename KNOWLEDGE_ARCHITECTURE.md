# Knowledge accumulation architecture

## Product boundary

Local AI Core is the knowledge system: source ingestion, normalization, provenance, retrieval, graph traversal, evaluation and controlled updates. Language/vision/audio models are replaceable workers for perception or language tasks; they are not the canonical store and do not get to silently promote their outputs into truth. Do not train a foundation model from scratch as a prerequisite for the product.

A useful answer should be able to show **which source passages support it**, what is directly stated versus inferred, and what remains uncertain. User corrections and repeated usage are evidence for evaluation and preference updates—not permission to rewrite facts or model weights without review.

## Current vertical slice (implemented)

- A user supplies a saved HTTPS Wikipedia article HTML page through Knowledge → Upload. No remote fetching or archive crawling occurs.
- Canonical Wikipedia page URL and article title are retained on the document.
- Up to 500 deduplicated same-site article links are recorded as `knowledge_relations` with `predicate=links_to` and visible anchor text as evidence.
- `GET /api/knowledge/graph?entity=...` and the Knowledge UI show direct incoming/outgoing links with the originating document and source URL.
- Import of the document and its extracted edges is transactional. Deleting a source document cascades to its edges.

**Semantics and limits:** these edges describe page navigation, not verified facts or causal dependencies. This slice does not fetch sources, ingest XML dumps/Wayback, preserve the exact archived response or revision/license, extract claims, resolve aliases, traverse multiple hops, or handle images/audio/video. HTML parsing is conservative and capped; links without readable anchor text are ignored. The existing document importer still supplies the separate chunk/search index.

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
Add a resumable dump reader, checkpoints, checksums, duplicate detection, attribution, revision identity and resource budgets. Test on a small pinned sample first; restart must not duplicate pages. Measure throughput and extraction coverage before scaling.

### C. Evidence-backed claims
Use typed assertions and exact passage references. Start with explicit structured markup (links/templates/infoboxes), then optional model-assisted candidates. Build a manually reviewed evaluation set and contradiction fixtures; never label a raw inferred edge as a fact.

### D. Archived web + multimodal
Add snapshot-aware Wayback ingestion with allowlisted acquisition and captured timestamps; image OCR, audio transcription, video keyframes/captions, tables and document adapters all produce provenance-bearing passages. Each adapter ships its own fixtures, confidence/status behavior and licensing notes.

### E. Deliberate improvement
Add entity resolution, bounded multi-hop reasoning, citation verification, correction review, user-controlled memory, versioned benchmark sets, and reversible index/model promotion. Define quality metrics before claiming the system “gets smarter.”

## Hardware/deployment fit

On an 8 GB RTX 3050 class machine, begin with disk-backed corpora, batch processing, smaller local perception/language models and resumable CPU-friendly parsers. Embeddings/graph indexes can be rebuilt. Large-scale dump parsing and foundation-model pretraining are not reasonable first milestones for that device; corpus acquisition and indexed storage will be the first operational constraints.
