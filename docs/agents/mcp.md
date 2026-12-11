# MCP read-only server

The application exposes an MCP endpoint at `/mcp/readonly/`. It lets an MCP
client search the bibliography corpus by meaning, read one document as Markdown,
and run one read-only SQL statement against it. The tools are declared in
[`src/lib/server/mcp/mcp-readonly-tools.js`](../../src/lib/server/mcp/mcp-readonly-tools.js).

## Tool descriptions and catalog truncation

A client may show only the first line of a tool description. OpenCode's Code
Mode does: it renders each tool as its signature plus the first line of the
description, and its inline budget of about 2 000 tokens is shared by every
configured MCP server. A namespace can therefore show one tool out of two,
labelled `(2 tools, 1 shown)`.

Keep the first line self-sufficient: name the access paths (BM25, `vectorize()`,
`RRF`, `semanticSearch`) and stay near 200 characters. A capability moved below
the first newline is invisible to such a client, and a reader takes the visible
line for the whole inventory. Do not use client-specific vocabulary such as
`search(...)`, which only exists in OpenCode Code Mode.

## Authentication and routing

- The public documentation page is `/mcp/`
  (`src/routes/(mcp)/mcp/+page.svelte`). It shows the endpoint, the reader role,
  the tool, the `vectorize()` contract, the live schema and client examples.
- The endpoint lives in the `(mcp)` route group, outside the `(private)` layout
  guard. It does not redirect to `/login`.
- `hooks.server.js` authenticates the `Authorization: Bearer <token>` header with
  the existing `api_tokens` table and sets `locals.authMethod = "bearer"` plus
  `locals.apiTokenId`.
- The MCP route refuses a session cookie: `locals.authMethod` must be `bearer`.
  This avoids exposing an arbitrary-SQL endpoint to a CSRF request from a
  logged-in browser.
- The application uses `trailingSlash = "always"`. The endpoint URL is
  `/mcp/readonly/`.

## Onboarding page

`/welcome/` is the default home page for new accounts. It shows the four latest
collections and guides the user through creating a token, configuring an MCP
client, and running a first tool call. The page reads
`get_welcome_page_data(_user_id)` and takes the confirmation from
`mcp_access_log`.

The root URL `/` sends a signed-in user to `/welcome/` while the user has no
successful call in `mcp_access_log`. A failed attempt keeps the user on the
onboarding page, where the page shows the failure. After the first successful
call, `/` opens the page chosen in Preferences. The Welcome choice is also
available there. The route lives in `src/routes/(private)/welcome/`.

## Sessions

`src/routes/(mcp)/mcp/readonly/+server.js` keeps a process-local `Map` of MCP
sessions: 30-minute idle TTL, 200 sessions maximum. A session is bound to the
token ID and user ID that created it. The transport is
`WebStandardStreamableHTTPServerTransport`.

This session ID is the transport session (`Mcp-Session-Id`). One transport
connection can serve several agent conversations, so it does not identify a
conversation. The access log stores it in `transport_session_id`.

The agent conversation is a different value. For every `tools/call`, OpenCode
sends its own session ID in `params._meta["ai.opencode/sessionID"]` (for example
`ses_...`). The server stores it in `client_session_id`. The value stays the
same across the turns of one conversation, so it groups calls by conversation,
not by turn. Other clients may omit it.

The session map is not shared between replicas. Keep `app.replicaCount` at 1
unless a shared store or sticky sessions are added.

## Database access

The MCP server never uses the application database role for user SQL. It builds
a separate connection from the application URL with the reader role and
password:

- `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_READONLY_POSTGRES_ROLE`
  (default `sklein_bibliography_mcp_reader`)
- `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_READONLY_POSTGRES_PASSWORD`

`ensureMcpReaderRole()` runs from `src/migrate.js`. It creates the role when the
application role has `CREATEROLE` (the Helm chart makes it a superuser),
grants `USAGE` on the application schema, `SELECT` on
`hierarchical_content_nodes`, `content_chunks` and `content_node_sources`, and
`EXECUTE` on the `IMMUTABLE` helpers and the ParadeDB functions. It also sets
`default_transaction_read_only`, `statement_timeout = 10s` and
`idle_in_transaction_session_timeout = 10s`.

A derived node sets `derivative_kind` and `derivative_variant`; both are null on
a source node. `content_node_sources` links a derived node to its sources, with
a role (`primary`, `secondary`, `compared`) and a position. The imported
frontmatter stays in `metadata`, so `metadata->'derivative'`,
`metadata->'translation'` and `metadata->'llm'` expose the derivation,
translator and generation details. `semanticSearch` returns `derivative_kind`
and `derivative_variant`; the source links are read with `readOnlySqlQuery` on
`content_node_sources`. The `kind` filter stays book/document; filter sources or
derivatives with `derivative_kind` in SQL.

The server also sends server-level `instructions` at initialization. They define
source and derived documents, explain the source graph, the roles and the
metadata keys, and state how to use a derived result: read its sources before
treating it as the original, use a translation to read a source in another
language, a summary for an overview, an analysis for interpretation, and cite the
source for its claims.

The role also sets `hnsw.ef_search = 200` and
`hnsw.iterative_scan = relaxed_order`, so the `vectorize()` SQL searches 200
candidates instead of the 40 the pgvector default returns, and a filter cannot
empty the candidate list.

The reader client repeats the same settings on every connection. Every query
also runs inside `BEGIN READ ONLY` with local timeouts. These are three
independent guards: role privileges, session defaults and transaction mode.

The client keeps `max = 5` connections with `idle_timeout = 30` and
`max_lifetime = 300`, and sets `application_name` to
`sklein-bibliography-corpus-indexer-mcp-readonly`, so `pg_stat_activity` and
`pg_stat_statements` separate the reader traffic from the application one. The
reader keeps the JIT: the user SQL can be a long analysis, which is where the
compilation pays off.

If the password is absent, `sqlReadonly` is `null`, the endpoint returns 503,
and non-MCP routes keep working.

## The `semanticSearch` tool

`semanticSearch` is a thin wrapper around `searchDocuments()` in
`src/lib/server/document-search.js`, the same function the `/documents/` page
uses. It runs BM25 over `hierarchical_content_nodes`, vector search over
`content_chunks`, fuses both rankings with Reciprocal Rank Fusion, and returns
the best matching passage per document.

The node BM25 index has two language fields: `content_fr` (French stemmer) and
`content_en` (English stemmer). `semanticSearch` queries both by default. When
writing a `readOnlySqlQuery` BM25 query, use
`(content_fr @@@ pdb.parse(...) OR content_en @@@ pdb.parse(...))` on nodes;
`content_chunks` still has a single `content` field.

The tool accepts:

- `query` (required): natural language question or keywords.
- `authors`: optional string or string array; every word must match.
- `title`: optional title words; every word must match.
- `kind`: optional document type, `book` or `document`. Omit to search both.
- `collection_nanoid`: optional collection nanoid, resolved globally.
- `collection_slug`: optional collection slug, resolved for the token owner.
- `collection_url`: optional `/collections/<nanoid>/<slug>/` URL, resolved
  globally. Provide at most one of the three collection references.
- `page`: default 1.
- `limit`: default 10, maximum 20.
- `purpose` (required): recorded in `mcp_access_log`.

Each result carries `content_node_id`, `nanoid`, `title`, `authors`,
`original_published_date`, `video_duration_seconds`, `source_url`, `kind`,
`chunk_index`, `heading_path`, `excerpt`, `distance`, `bm25_rank`, `vector_rank`,
`rrf` and `url`. `video_duration_seconds` is the source video length in seconds;
it is null when the document has no video. The agent can
use `content_node_id` and `chunk_index` with `readOnlySqlQuery` to read the full
chunk.

`url` is an absolute citation link. It points to
`/documents/<nanoid>/#chunk-<chunk_index>` when the result has a chunk, and to
`/documents/<nanoid>/` otherwise. The origin comes from
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN`; in development the request origin is
the fallback. The site resolves the chunk anchor to the block that holds the
chunk, then scrolls to it and highlights it. See
[ADR 005](../decisions/2026-12_005-document-citation-anchors.md).

`searchDocuments()` gained an optional `pageSize` parameter. The default remains
15, so the web UI keeps its pagination. `groupVectorRows()` now keeps
`chunk_index`, and `bm25Search()` selects `id`, so BM25-only results also carry
an identifier.

`semanticSearch` runs fixed SQL through the application database role. It does
not accept SQL from the client. `readOnlySqlQuery` remains the only arbitrary
SQL path and keeps using the reader role.

If the embedding provider is unavailable, `searchDocuments()` falls back to
BM25 and the tool returns `semantic_error` in its payload. The call still
succeeds and is logged as successful.

## Custom hybrid queries with RRF

`semanticSearch` fuses a fixed BM25 query and a fixed vector query. When that
tool does not expose the filter you need, the `readOnlySqlQuery` description
shows how to build both rankings and fuse them in SQL:

- BM25 ranks `hierarchical_content_nodes`; vectors rank `content_chunks`.
- Group the chunks by `content_node_id`, keep the best chunk per node, then rank
  the nodes.
- Fuse with `1/(RRF_K + rank)` on each list, using the same `RRF_K` as
  `fuseRrf()` in `src/lib/server/document-search.js`.

The example keeps source nodes only (`derivative_kind IS NULL`) and applies that
filter to both CTEs. A filter on one side only makes the two lists cover
different sets.

## The `readDocument` tool

`readDocument` reads one content node as Markdown, in pages, by `nanoid`. It uses
the reader role and one or two fixed queries; it never accepts SQL.

- `nanoid` (required): the content node identifier.
- `offset`: character offset in the Markdown body, default 0.
- `maxCharacters`: page size, default
  `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_DEFAULT_MAX_OUTPUT_CHARS` (50000),
  maximum `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_MAX_OUTPUT_CHARS` (200000).
- `purpose` (required): recorded in `mcp_access_log`.

The response is raw Markdown. Its first line is an HTML comment:
`<!-- readDocument nanoid=... offset=0 next_offset=50000 total_chars=639526 container=false url=https://.../documents/.../ -->`.
The header also carries `video_duration_seconds=819` when the document has a
video source. The `url` field is present when the public origin is known. When
`next_offset` is not null, the agent calls the tool again with that offset.
The offset and the page length are PostgreSQL character counts, not UTF-16
units, so accented text or an emoji cannot desynchronise the pages.

A container (`markdown_source_file IS NULL`) has no content of its own. The tool
returns a Markdown table of its descendants, ordered by `(position, id)`:

| depth | nanoid | title | kind | chars | tokens |
| ----- | ------ | ----- | ---- | ----- | ------ |

`kind` is `container` or `markdown`; `chars` and `tokens` describe the node
itself. The agent reads a section with a second `readDocument` call. The outline
is truncated at a row boundary when it exceeds `maxCharacters`.

The tool records `query = nanoid`, `tool_arguments = {offset, maxCharacters}`
and `result_meta = {offset, next_offset, total_chars, is_container, sections}`
in `mcp_access_log`. `truncated` is true when a next page or a truncated outline
remains.

## Collections

A collection is a user-curated page that presents books and documents. Its body
is a semantic HTML fragment imported by the admin CLI; see
[`collections.md`](collections.md). The MCP exposes the collection as a search
scope and as a readable page.

`semanticSearch` accepts `collection_nanoid`, `collection_slug` or
`collection_url`. The resolver lives in
`src/lib/server/mcp/collection-reference.js`; the pure parsing and building
functions live in `src/lib/server/mcp/collection-url.js`. The scope resolves the
collection items by stable slug, then expands each root to its whole subtree, so
a book collection also searches its chapters. The node ids are passed to
`searchDocuments()` as `nodeIds` and become an `n.id = ANY(...)` filter on the
BM25 and vector paths.

An empty collection returns an empty result with a `next_step`; an unknown
reference is a validation error. The `filters.collection` object echoes the
resolved nanoid, slug, title and URL.

`listCollections` takes `limit` (default 50, max 200), `offset` and `purpose`.
It lists the token owner's collections only, with `nanoid`, `slug`, `title`,
`item_count`, `updated_at` and `url`.

`readCollection` takes one collection reference, `offset`, `maxCharacters` and
`purpose`. It returns the collection, its items and its body converted from HTML
to text with `html-to-text`. The body is paginated: when `next_offset` is not
null, the agent calls the tool again. A document that disappeared from the
corpus keeps its slug and has `available=false`.

The collection tools record `collection_nanoid`, `collection_slug`,
`collection_url`, `offset` and `maxCharacters` in `tool_arguments`.

## The `vectorize()` rewrite

`readOnlySqlQuery` accepts a virtual `vectorize('...')` call. The rewrite lives in
`src/lib/server/mcp/vectorize-sql.js` and uses `pgsql-parser` / `pgsql-deparser`
(the real PostgreSQL 18 parser, MIT).

Pipeline:

1. `parse(sql)` validates the statement and finds every `FuncCall` named
   `vectorize`.
2. The argument must be one `A_Const` string literal. Column references,
   expressions, `OVER`, `FILTER` and schema-qualified calls are rejected.
3. The distinct texts are embedded through `getQueryEmbeddings()`.
4. Each `FuncCall` node is replaced by a `TypeCast` around an `A_Const` holding
   `[0.1,...]`. The node template is parsed once from
   `SELECT '[0]'::vector`.
5. `deparse(ast)` rebuilds the SQL. The original text is not preserved: comments
   are dropped and formatting is normalized. That is fine because the SQL is
   executed immediately.
6. The rewritten SQL is parsed again and checked for a remaining `vectorize`
   call.
7. The statement is executed through the read-only client.

The AST replacement avoids byte offsets. `libpg-query` reports byte offsets, not
JavaScript string indices, so a textual replacement would break on accented text
before a call. The deparse route sidesteps that entirely.

Limits (environment variables in `mcp-readonly-tools.js`):

- max 8 distinct texts per query
- max 2000 characters per text
- max 100 000 characters per query
- large-read warning threshold: `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_LARGE_RESULT_ROWS`
  (default 50)
- no `SELECT INTO`, `FOR UPDATE`/`FOR SHARE`, DDL, `DO`, `COPY` or multiple
  statements

## Query performance

The `readOnlySqlQuery` description teaches the LLM the access paths: no `LIKE`
over `content_chunks.content`, chunk reads by `content_node_id` and
`chunk_index`, the two trigram expressions for title and author filters,
`LIMIT`, the 10 s `statement_timeout`, `EXPLAIN (ANALYZE, BUFFERS)` and the
`jit` flag. It also documents Reciprocal Rank Fusion for a custom hybrid query:
the formula `1/(RRF_K + rank)` on each ranking, the same `RRF_K` as `fuseRrf()`,
and the rule that BM25 ranks `hierarchical_content_nodes` while vectors rank
`content_chunks`, so the two lists meet on `content_chunks.content_node_id`.
Keep those examples aligned with the indexes in `sqls/schema.sql` when an index
changes.

The tool accepts an optional `jit` boolean:

- omitted: the reader default applies (`jit = on`, compiled above the standard
  cost thresholds).
- `false`: `SET LOCAL jit = off` for the call.
- `true`: `SET LOCAL jit = on` and the three cost thresholds at `0`, so the
  compilation runs even for a query the planner estimates as cheap.

`SET LOCAL` scopes the choice to the transaction, so a pooled connection does
not keep it. The value goes to `mcp_access_log.tool_arguments.jit`.

When the database spends at least
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_SLOW_QUERY_MS` (default 500 ms) on a
successful query, the response ends with a hint that names `LIMIT`, narrower
columns, indexed filters and `EXPLAIN (ANALYZE, BUFFERS)`, plus the `jit`
advice. The embedding time of `vectorize()` is excluded: the hint measures the
transaction only. `result_meta.database_ms` keeps the database time apart from
`duration_ms`, and `result_meta.warnings` lists `large_chunk_read` and
`slow_query`. An `EXPLAIN` call never gets the hint.

## Embeddings and cost

`src/lib/server/mcp/query-embeddings.js` reads `query_embedding_cache`, embeds
the misses in one `embedTexts(..., { inputType: "query" })` call, and writes the
new vectors back. `vectorize` always uses the query model (`voyage-4-lite` by
default), not the document model stored in `content_chunks.embedding_model`.

The cache costs two SQL calls per query whatever the number of texts: the stored
function `get_query_embeddings(_keys jsonb)` resolves every key and bumps the
hit counters in one `UPDATE`, and `put_query_embeddings(_rows jsonb)` inserts
the misses in one `INSERT ... ON CONFLICT DO NOTHING`. A query with 8 texts
therefore does not issue 16 round-trips.

The result carries `calls`, `cacheHits`, `tokens`, `costUsd` and `ms`. These
values go to `mcp_access_log`.

## Semantic search diagnostics

`semanticSearch` returns `filters`, `semantic_diagnostics` and `next_step`.
`semantic_error` has four values:

- `no-vectors`: no chunk is vectorized for the current document model and
  strategy.
- `filtered-out`: vectorized chunks exist, but the `authors`, `title` or `kind`
  filters remove all of them.
- `no-matches`: no filter is active, but the query matches no vector.
- `unavailable`: the embedding provider or cache failed; the result is BM25 only.

When the result is empty, `next_step` says which case applies and suggests
listing authors or removing a filter. When the result is not empty, `next_step`
tells the agent to read only the returned `content_node_id` and `chunk_index`
passages.

`semantic_diagnostics` carries the counts used by that message:
`corpus_vectors`, `filtered_vectors`, `selection_total` and `corpus_total`.

## Access log

`mcp_access_log` is created by `sqls/migrations/00016_mcp_access_log.sql` and
extended by `00017_mcp_access_log_tool_details.sql` and
`00019_mcp_access_log_client_session.sql`. `recordMcpAccess()` inserts one row
per tool call in a `finally` block, so a query that fails after embedding still
records the embedding cost.

`transport_session_id` holds the MCP transport session UUID, the
`Mcp-Session-Id` value. `client_session_id` holds the conversation ID that the
client sent in the `tools/call` metadata, when it sends one. OpenCode fills it
with its `ai.opencode/sessionID` value. It is an opaque correlation value, never
an authentication input, and it is NULL for clients that do not provide it.

The row keeps the SQL as the client wrote it, with `vectorize('...')`, never the
rewritten SQL with the vector literal. The `vectorize_calls` and
`vectorize_cache_hits` columns count distinct texts, not occurrences. For
`semanticSearch`, they count the single query embedding as one call or one cache
hit, and `query` holds the natural language query.

`tool_arguments` holds the arguments specific to the tool, without `query` and
`purpose` (already stored in their own columns). For `semanticSearch` it records
`authors`, `title`, `kind`, `limit`, `page` and `maxCharacters`; for `readOnlySqlQuery`
it records `maxCharacters`. Strings are capped at 200 characters, arrays at 20
items and the whole JSON at 4 KB. It never contains a vector.

`result_count` is the number of rows or documents returned. `result_total` is
the number of matches before paging for `semanticSearch`, and the same value as
`result_count` for `readOnlySqlQuery`. `result_meta` holds `hybrid`,
`semantic_error`, `semantic_source`, `total_pages`, `semantic_diagnostics` and,
for a large SQL read, `warning`.

`readOnlySqlQuery` appends a warning when a result has at least
`MCP_LARGE_RESULT_ROWS` rows (default 50) and selects `content` from
`content_chunks` (or uses `SELECT *`). The warning reminds the agent to read only
the `chunk_index` values returned by `semanticSearch`; `result_meta.warning` is
set to `large_chunk_read`.

`/mcp/log/` is a `(private)` page. It filters both the row query and the
aggregate query on `user_id = locals.user.id`; the loader never reads a user ID
from the URL. The `Token` column joins `api_tokens`, so a deleted token shows a
dash. The Arguments and Results columns show `tool_arguments`, `result_count`,
`result_total` and `result_meta`; rows written before 00017 show `—`. The detail
footer shows Client, Session, IP and Token; Session is `client_session_id`, with
a dash when the client sent no metadata.

## Troubleshooting

- `503 MCP read-only access disabled`: the reader password is missing, or the
  reader role could not be created. Check the migrate logs.
- `401 Unauthorized`: the request has no Bearer token, or the token is expired.
  A session cookie is not accepted.
- `PostgreSQL error: function vectorize(text) does not exist`: the rewrite did not
  see the call. It is inside a string, a dollar-quoted body, a `DO` block or a
  statement the server rejects. Only top-level SQL expressions are rewritten.
- `Session not found`: the process restarted, the session expired, or the
  request came from another replica. Re-run `initialize`.
- POST returns a redirect: use `/mcp/readonly/` with the trailing slash.

## Tests

`test/vectorize-sql.test.js` covers the rewrite without a database: comments,
strings, dollar-quoted bodies, accents, quoted identifiers, schema-qualified
calls, non-literal arguments, multiple statements, locking selects and duplicate
texts.

`test/semantic-search.test.js` covers filter normalization, paging bounds and
the mapping from `searchDocuments()` results to the MCP output, including
BM25-only snippets and `<mark>` tags.

`test/search-diagnostics.test.js` covers the semantic error classification, the
next-step messages and the large-read warning.

Run them with `pnpm test`.
