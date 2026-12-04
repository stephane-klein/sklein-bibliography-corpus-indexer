---
status: accepted
date: 2026-12-04
decision-makers: Stéphane Klein
ai-assistants: DeepSeek V4.1 Flash (OpenCode Go)
---

# ADR 005 — Chunk anchors for document citations

## Context and Problem Statement

The MCP `semanticSearch` tool returns an excerpt of a passage, but no link to
the passage on the site. A reader who follows a citation must open the document
and find the passage by hand. On the site itself, a reader cannot copy a link to
one paragraph.

The site renders Markdown to HTML on demand. The retrieval table
`content_chunks` already stores one row per passage with a `chunk_index`, and the
page receives the document body. The question is how to connect a chunk to a
rendered element without adding a second, stale mapping.

## Decision Drivers

- A citation must open the site on the cited passage.
- The anchor must survive a page reload and a browser back/forward navigation.
- The solution must work with the existing corpus without an SQL migration or a
  new embedding run.
- A paragraph split into several chunks must still have one visible target.
- The page must keep one link to copy for a paragraph and one for a section.

## Considered Options

- **A. Store a block reference at import time** — add an anchor or a block
  ordinal to `content_chunks`, or to the sidecar schema.
- **B. Match chunk text against the Markdown at render time** — the page loads
  the chunk texts and finds each one in the body before rendering.
- **C. Number the rendered paragraphs only** — the page gives every paragraph an
  ordinal anchor, and the MCP cannot map a chunk to that ordinal.

## Decision Outcome

Chosen option: **B. Match chunk text against the Markdown at render time**.

The page query loads `chunk_index` and `content` for the document. The renderer
finds each chunk text in the Markdown sequentially, maps its start and end lines
to a markdown-it block token, and adds these attributes:

- `id="chunk-<first chunk index>"`;
- `data-chunk-start` and `data-chunk-end`, the chunk range of the block.

A paragraph split into several chunks keeps the id of its first chunk and the
range of all its chunks. A citation to any chunk of the range opens the same
block. When no single token covers the whole chunk, the block that holds the
chunk start becomes the target.

Headings get a readable `#section-<slug>` anchor. The slug removes accents and
replaces every non-alphanumeric character with `-`. A repeated slug gets a
`-2`, `-3` suffix.

The page copies the absolute URL on a click and updates the address bar. The
block stays highlighted while its anchor is the active one, and a short flash
marks the arrival. The copy link of the active block stays visible. A chunk URL
that has no element of its own, because the chunk starts inside a longer
paragraph, is resolved through `data-chunk-start` and `data-chunk-end`.

`semanticSearch` adds a `url` field to every result, and the `readDocument`
header adds the document URL. The origin comes from
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN`, with the request origin as the
development fallback.

### Consequences

- Good, because no database migration and no new embedding run are needed. The
  chunk texts already exist in `content_chunks`.
- Good, because the rendered anchor follows the actual HTML, including lists,
  tables, blockquotes and footnotes.
- Good, because the MCP result and the page share one URL format
  (`/documents/<nanoid>/#chunk-<index>`).
- Bad, because a chunk index is stable only while the Markdown and the chunker
  do not change. A later edit can move the anchors of the following chunks.
- Bad, because the page transfers the chunk texts from PostgreSQL to the
  process on every render. The largest chapter of the current corpus holds a few
  hundred chunks, which stays small.
- Bad, because a chunk whose text no longer exists in the Markdown source gets no
  anchor. The URL still opens the document, without scrolling.
- Bad, because a chunk that spans several top-level blocks is anchored on its
  first block.

## Pros and Cons of the Options

### A. Store a block reference at import time

- Good, because the page would load only small anchor values.
- Bad, because it changes the sidecar schema or the chunks sync payload.
- Bad, because existing sidecars need a re-import, and a sidecar rewrite can drop
  the embedding fields.

### B. Match chunk text against the Markdown at render time

- Good, because it works with the current data.
- Good, because the mapping uses the real rendered tokens.
- Bad, because the page pays for the chunk text transfer on every render.

### C. Number the rendered paragraphs only

- Good, because the renderer stays simple.
- Bad, because the MCP cannot know which paragraph holds a chunk, so its URLs
  cannot point to a passage.

## More Information

- The page implementation is in
  [`src/routes/(private)/documents/[nanoid]/`](<../../src/routes/(private)/documents/[nanoid]/>).
- The anchor renderer is in
  [`src/lib/server/markdown.js`](../../src/lib/server/markdown.js).
- The MCP URL builder is in
  [`src/lib/server/mcp/semantic-search.js`](../../src/lib/server/mcp/semantic-search.js).
