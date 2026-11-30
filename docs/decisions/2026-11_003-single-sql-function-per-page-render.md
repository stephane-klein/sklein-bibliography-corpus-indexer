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

Every page that needs several values derived from the database is served by a
single stored SQL function returning one JSONB document, built with CTEs for the
page, the total and the lookups. The JavaScript `load` decodes the JSON and applies
the presentation logic: page arithmetic, hrefs, formatting. A page render therefore
costs **one round-trip** regardless of how many values it needs.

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
- Keep the JSON contract small and document it with `COMMENT ON FUNCTION`.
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

Recorded as follow-ups, in the order they should be taken:

- `/documents/[nanoid]` — `get_document_page_data(_nanoid, _embedding_model)`
  returns the content node, the recursive outline and the book navigation. The
  JavaScript keeps `buildOutline()` and `buildBookNavigation()`.
- `/documents` — the search page stays out of scope for now: the query embedding is
  computed by an external provider before any SQL runs, and the hybrid path keeps
  several statements by construction.

### Consequences

- Good, because a page render costs one round-trip instead of two or more.
- Good, because one statement replaces several parse/plan/execute cycles and
  result-set parsings with one parse, one plan and one JSON payload to decode.
- Good, because intermediate values stay in the database.
- Good, because the functions live in `sqls/functions.sql` and reload idempotently:
  a body edit takes effect on the next `pnpm migrate` without a new migration.
- Good, because the SQL is testable in isolation and documents the page contract.
- Neutral, because `created_at` arrives as an ISO string instead of a `Date`; the
  component already calls `new Date(row.created_at)`.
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
