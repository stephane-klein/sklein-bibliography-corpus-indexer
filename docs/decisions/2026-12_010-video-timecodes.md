---
status: accepted
date: 2026-12-13
decision-makers: Stéphane Klein
ai-assistants: DeepSeek V4.1 Flash (OpenCode Go)
---

# ADR 010 — Video timecodes in transcripts

## Context and Problem Statement

Some video transcripts start each paragraph with a `[mm:ss]` or `[h:mm:ss]`
marker. The marker comes from the transcript producer and points to a position
in the source video. The webapp must show a link to the right YouTube second on
the document page. The MCP search must return the same position as a structured
value.

The chunker keeps the marker in the chunk text. The embedder must not treat the
marker as meaning. Existing documents already have content and embeddings, and a
new embedding run costs money. The upgrade path must add the timecode without
rebuilding the vectors.

## Decision Drivers

- A reader must open the source video at the paragraph start.
- A RAG client must read the timecode without parsing an excerpt.
- The marker is position metadata, not semantic content.
- Existing documents must keep their vectors when they gain timecodes.
- The renderer already matches a chunk to a rendered block by its text
  ([ADR 005](2026-12_005-document-citation-anchors.md)).

## Considered Options

- **A. Parse the marker at render time only** — no column; the page reads the
  marker from `content_chunks.content`.
- **B. Store `start_seconds` on the chunk** — keep the marker in `content`, add
  a typed column, and exclude the marker from the embedding input.
- **C. Strip the marker from the chunk text** — store only `start_seconds` and
  change the chunk-to-block matching.

## Decision Outcome

Chosen option: **B. Store `start_seconds` on the chunk.**

The column makes the timecode a first-class value for the page and the MCP. The
marker stays in `content`, so the existing chunk-to-block matching keeps working
and the transcript stays faithful. The embedding input removes the marker.

### The marker stays in the chunk text

`content_chunks.content` keeps the leading marker. The renderer replaces the
marker with a clickable badge when the text has one. When the imported text has
no marker, the renderer prepends the badge from `start_seconds`. The same render
path serves a fresh import and a metadata-only upgrade.

### The embedding input removes the marker

`embeddingTextOf()` removes a leading marker before it builds the text sent to
the embedding model. A document without timecodes keeps the same input and the
same hash, so the existing corpus is not re-embedded.

### The upgrade writes only `start_seconds`

`upgrade-timecodes` reads the Markdown, chunks it, and sends the chunk index,
the start second and the chunk text to
`PUT /api/v1/admin/hierarchical-content-chunks/start-seconds`. The endpoint
checks the text after removing the marker and normalizing whitespace, then calls
`set_content_chunk_start_seconds`. The stored function updates only
`start_seconds` and `updated_at`. It never touches `content`, the embedding
columns, the sidecar or the embeddings binary.

### The MCP returns the timecode as a structured value

`semanticSearch` adds `timecode_seconds` and `timecode_url` to each result.
`timecode_url` is a YouTube deep link when `source_url` is a YouTube URL; it is
null otherwise.

### Strengths and weaknesses of the chosen option

**A reader must open the source video at the paragraph start**

- Good, because the page renders a link from a typed column, including for a
  document whose stored text has no marker.
- Good, because the link survives a change of the badge label.

**The marker is position metadata, not semantic content**

- Good, because the embedding input excludes the marker without changing the
  input of a document without timecodes.
- Bad, because the marker stays in `content` and the BM25 index on
  `content_chunks.content` indexes it. The impact is small.

**Existing documents must keep their vectors**

- Good, because the upgrade command updates one column and keeps every vector.
- Good, because the text comparison refuses a shifted chunk index, so a wrong
  timecode does not land on a paragraph.
- Bad, because the stored text and the new Markdown can differ by line wrapping.
  The comparison normalizes whitespace, so the values still match.

**The chunk-to-block matching keeps working**

- Good, because the marker stays in the chunk text and ADR 005 needs no change.
- Bad, because the column duplicates a value already present in the text. The
  duplication is deliberate: the text is the display and citation source, the
  column is the typed value.

## Pros and Cons of the Other Options

### A. Parse the marker at render time only

**Strengths**

- No migration and no sidecar change.
- The page can parse the marker from the chunk content.

**Weaknesses**

- The MCP cannot return a typed value without parsing the excerpt.
- A document whose stored text has no marker cannot show a timecode.
- The client repeats the parsing rule.

### C. Strip the marker from the chunk text

**Strengths**

- The chunk text is clean for BM25 and for a RAG excerpt.
- The timecode exists only once, in the column.

**Weaknesses**

- The chunk text no longer appears verbatim in the Markdown, so ADR 005's text
  matching needs a new rule.
- A shifted index or a reflow makes the matching fragile.
- Existing sidecars would need a new chunking run.

## More Information

- The page renderer is in
  [`src/lib/server/markdown.js`](../../src/lib/server/markdown.js).
- The timecode helpers are in
  [`src/lib/shared/video-timecode.js`](../../src/lib/shared/video-timecode.js).
- The upgrade command is in
  [`packages/cli/src/upgrade-timecodes.js`](../../packages/cli/src/upgrade-timecodes.js).
- Related decision:
  [ADR 005](2026-12_005-document-citation-anchors.md).
