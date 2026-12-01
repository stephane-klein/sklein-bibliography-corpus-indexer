---
status: accepted
date: 2026-11-30
decision-makers: Stéphane Klein
ai-assistants: DeepSeek V4.1 Flash (OpenCode Go)
---

# ADR 003 — One stored SQL function (CTE + JSON) per page render

## Context and Problem Statement

A page render often needs several values derived from the same tables: a paginated
list and its total, a document and its outline, a session and its user. Fetching
them from JavaScript costs one PostgreSQL round-trip per value.

In this project, `/mcp/log` runs its page query and its totals query in parallel,
and `/documents/[nanoid]` runs the content node query, the outline query and the
navigation query. The authentication hook also reloads the `users` row it has
already joined for the session or the API token.

A round-trip is more than network latency: the driver serializes the parameters,
the server parses and plans the statement, executes it and serializes the result,
then the client parses it back into objects. Orchestrating the values from
JavaScript also forces intermediate values to cross that boundary and re-applies
the same filters in separate statements.

On a remote deployment, network latency dominates. Locally, the repeated
parse/plan/execute cycles and result parsing still add up.

## Decision Drivers

- Reduce the number of round-trips per page render (target: one). The rule applies
  to every page, not just the first one.
- Let the planner see the whole page in one statement: one parse and one plan
  instead of N, with intermediate datasets computed once and reused across CTEs.
- Keep intermediate values inside the database: only the final JSON payload crosses
  the process boundary.
- Keep page data correct and stable: identical ordering, pagination and totals as
  before.
- Follow the project's existing stored-function pattern (`sqls/functions.sql`,
  reloaded on every `pnpm migrate`).
- Keep the dynamic query parameters (pagination, filters, sort) expressible in one
  static statement.

## Considered Options

- **A. One stored SQL function per page render** — one function returning one JSONB
  payload, defined in `sqls/functions.sql`, with CTEs for the page, the total and
  the lookups.
- **B. One big inline CTE query built in JavaScript**, without a function.
- **C. Hybrid two-query approach** — keep the paginated page query dynamic in
  JavaScript and merge only the metadata into one CTE query.
- **D. Status quo** — the N-queries orchestration from JavaScript.

## Decision Outcome

Chosen option: **A. One stored SQL function per page render**, because it reaches
the single round-trip target with a contract that can be tested in isolation, and
because stored functions are already a project pattern (`generate_nanoid`).

Every page's data that needs several values derived from the database is served by
a single stored SQL function returning one JSONB document, built with CTEs for the
page, the total and the lookups. The JavaScript `load` decodes the JSON and applies
the presentation logic: page arithmetic, hrefs, formatting. The page data therefore
costs **one round-trip** regardless of how many values it needs.

An auxiliary list (the documents author picker) or two independent scans whose
parallelism matters (the hybrid search candidates) may stay separate parallel
queries: serializing them into the page function adds their duration to the render.
The measurements are recorded under "Applications".

### Conventions

- Functions live in `sqls/functions.sql`, reloaded in full at each `pnpm migrate`.
  Use `CREATE OR REPLACE`; use `DROP FUNCTION IF EXISTS` only when the signature
  changes.
- Prefer `LANGUAGE sql STABLE PARALLEL SAFE` for declarative bodies. Reserve
  `LANGUAGE plpgsql` for control flow.
- Prefix function parameters with `_` (`_limit`, `_offset`, `_from`, `_to`).
- Call the function with named-argument notation: `SELECT f(_limit => $1::int)`.
  All arguments must use the named form, because PostgreSQL rejects a positional
  argument that follows a named one.
- A tagged template cannot express `_limit => $1`, so these calls use
  `sql.unsafe(sql, params)`.
- `sql.unsafe()` sends an unnamed statement, which PostgreSQL always plans on
  demand with the real parameter values. This matters for a function that branches
  on a parameter (for example direction-guarded `UNION ALL` branches) or that
  depends on an index-only count and an early-exit `LIMIT`. A tagged template is
  prepared under a name by default, and PostgreSQL may switch to a generic plan
  after a few executions.
- Cast `bigint` columns to text (`id::text`) when the payload feeds a JavaScript
  string. JSON numbers lose precision above 2^53.
- `timestamptz` values arrive as strings in the server's `DateStyle` output; when a
  browser will call `new Date()` on them, emit an ISO 8601 UTC string with
  `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`.
- Give the function's `ORDER BY` and filters an index that serves them.
- Build filter conditions inside the function from typed arguments and quote every
  value with `format('%L')`; never pass an SQL fragment into the function. When each
  word needs its own `ILIKE` so the trigram index keeps serving the condition, this
  means `EXECUTE`, and the function's statement is planned on every call.
- Keep the JSON contract small and document it with `COMMENT ON FUNCTION`.
- Set `jit = off` on a page function whose recursive LATERAL pushes the planner's
  estimate above `jit_above_cost`: the compilation can cost more than the query.
- The same rule applies to request middleware: when the session or API token check
  needs the user row, join it into the same statement instead of running a second
  `SELECT` on `users`.
- Migrations must not call functions defined here. A migration that needs a
  function in a column `DEFAULT` creates its own bootstrap copy, which
  `sqls/functions.sql` then replaces.

### Applications

Applied now, the middleware case: `validateSession` and `validateApiToken` join the
`users` row into their session and token lookups, and `src/hooks.server.js` no
longer runs a second `SELECT` on `users`. A session or bearer-authenticated request
saves one round-trip.

Applied now, the first page: `/mcp/log`. Before, the page load ran its page query
and its totals query in parallel. `src/lib/server/mcp-access-log.js` now calls
`get_mcp_access_log_page_data(_user_id, _from, _to, _limit, _offset)`, which
returns one document:

```json
{
  "rows": [
    {
      "id": "136",
      "created_at": "2026-11-30T16:16:07Z",
      "tool_name": "readOnlySqlQuery",
      "tool_arguments": {},
      "embedding_cost_usd": 0
    }
  ],
  "total": 136,
  "totals": {
    "vectorize_calls": 13,
    "vectorize_cache_hits": 0,
    "embedding_tokens": 243,
    "embedding_cost_usd": 0.000005
  }
}
```

The `page` CTE walks `idx_mcp_access_log_user_created_at (user_id, created_at
DESC)` for the user filter, the `created_at DESC` order and the `LIMIT/OFFSET`.
The JSON aggregate carries an explicit `ORDER BY created_at DESC, id DESC`: the
array order and the tie-break between two rows with the same timestamp are part of
the contract instead of a planner detail. `id` is emitted as text and `created_at`
as a UTC ISO 8601 string. The two date bounds are optional, and the planner folds
`(_from IS NULL OR ...)` away because `sql.unsafe()` sends an unnamed statement
planned with the real values.

Applied now, the documents page. `get_documents_page_data(_q, _author_words,
_author_names, _title_words, _kind, _embedding_model, _page, _page_size)` serves the
list and the BM25 search: one JSONB document with the page, the counts and the
pagination. The filters are built inside the function with `format('%L')`, one
`ILIKE` condition per word, so the trigram indexes on `immutable_unaccent(title)`
and `immutable_unaccent(immutable_authors_text(authors))` keep serving each
condition. Passing the words as an array and filtering with
`bool_and(unnest(...))` measured 39 ms against 0.5 ms for the indexed form, which
is why the dynamic path exists.

The function counts first and gives the page query literal `LIMIT` and `OFFSET`
values: an `OFFSET` subquery made PostgreSQL re-execute the chapter-stats LATERAL,
409 ms against 81 ms. The page roots are selected in a `page_nodes` CTE before the
LATERAL, so the rows skipped by `OFFSET` do not pay for their chapter stats. The
stats count each subtree node's chunks through
`content_chunks_node_chunk_unique (content_node_id, chunk_index)` instead of
hashing the whole `content_chunks` table (94,916 rows, 43 ms per render).

Both page functions set `jit = off`. The recursive LATERAL makes the planner
estimate millions of rows, above `jit_above_cost`, and the compilation alone took
about 250 ms on `?page=2` (292 ms with JIT, 45 ms without) for a query whose real
work is a few milliseconds. With the page-nodes selection and the per-node index
counts, `?page=2` went from 301 ms to 21 ms. The list filter on `kind` uses the
direct `CASE` because the list only contains roots; `?kind=book` went from 536 ms
to 58 ms.

The author picker stays a separate query, run in parallel by the route: merging it
into the page function adds its 12 ms to the render wall time instead of hiding it
behind the page query. The hybrid search keeps its two candidate queries in
parallel and its prepared plans: one function returning both lists ran the BM25 and
vector scans one after the other and added about 6 ms to the render wall time. The
page is opt-in and the saved round-trip did not pay for that latency. The query
embedding remains outside SQL: a cache read, then the provider call on a miss.

Recorded as a follow-up:

- `/documents/[nanoid]` — `get_document_page_data(_nanoid, _embedding_model)`
  returns the content node, the recursive outline and the book navigation. The
  JavaScript keeps `buildOutline()` and `buildBookNavigation()`.

### Consequences

- Good, because the page data costs one round-trip instead of two or more.
- Good, because one statement replaces several parse/plan/execute cycles and
  result-set parsings with one parse, one plan and one JSON payload to decode.
- Good, because intermediate values stay in the database.
- Good, because the functions live in `sqls/functions.sql` and reload idempotently:
  a body edit takes effect on the next `pnpm migrate` without a new migration.
- Good, because the SQL is testable in isolation and documents the page contract.
- Neutral, because `created_at` arrives as an ISO string instead of a `Date`; the
  component already calls `new Date(row.created_at)`.
- Bad, because a function that builds its filters uses `EXECUTE`, so its statement
  is planned on every call. The list and BM25 functions still measure faster than
  the three or four prepared queries they replace.
- Bad, because the author picker and the hybrid candidates stay separate parallel
  queries: one function would serialize them and lengthen the render.
- Bad, because `sql.unsafe()` gives up the tagged template: placeholders and the
  parameter array must stay in sync by hand.
- Bad, because the JSON contract is not type-checked; the `COMMENT ON FUNCTION` and
  this ADR carry it.

## Pros and Cons of the Options

### A. One stored SQL function per page render

- Good, because it achieves the single round-trip goal with a testable contract.
- Good, because stored functions are already a project pattern (`generate_nanoid`).
- Bad, because of the implicit JSON contract and the manual placeholder/parameter
  pairing in `sql.unsafe()`.

### B. One big inline CTE query in JavaScript

- Good, because no function is needed.
- Bad, because the giant query would live in the route layer, harder to test in
  isolation than a function.
- Bad, because the full SQL text crosses the network and is parsed on every call,
  whereas a stored function call transmits only a short reference and its body is
  parsed once at creation.

### C. Hybrid two-query approach

- Good, because the dynamic page query stays index-optimal.
- Bad, because it keeps two round-trips and still orchestrates from JavaScript.

### D. Status quo

- Good, because already implemented and correct.
- Bad, because it issues two or more round-trips per page render.

## More Information

- `sqls/functions.sql` — the function definitions, loaded at the end of every
  migration run.
- [`docs/agents/sql-functions.md`](../agents/sql-functions.md) — loading,
  idempotence and the page-render call pattern.
- Source doctrine:
  [sveltekit-ssr-skeleton commit 4370a7f](https://github.com/stephane-klein/sveltekit-ssr-skeleton/commit/4370a7f0ae74ebf9a7e4cd83f6d46ee231d259b4).
