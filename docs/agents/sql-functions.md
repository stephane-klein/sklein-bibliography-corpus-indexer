# Stored Functions Implementation Notes

## Architecture Overview

- **File**: `sqls/functions.sql` — stored functions, written by hand
- **Loaded by**: `src/migrate.js`, after the `postgres-shift` migrations
- **Reloaded**: on **every** `pnpm migrate` (not versioned as a migration)

`sqls/migrations/` is versioned and each migration runs exactly once (tracked by
`postgres-shift`). Stored functions are kept out of that history: `functions.sql`
is the current source of truth and is re-executed in full on every migrate, so
editing a function and re-running `pnpm migrate` is enough to apply the change.

```
src/migrate.js
    shift({ sql, path: MIGRATIONS_PATH, ... })   # once per migration
    logger.info("Loading SQL functions")
    sql.begin(async (tx) => tx.file(FUNCTIONS_PATH))   # every run
    logger.info("SQL functions loaded")
```

This is why `sqls/functions.sql` ships in the production image (`Containerfile`
copies `sqls/`) and why `entrypoint.sh` runs `src/migrate.js` before `serve`.

## Idempotence

Because the file is reloaded on every run, it MUST be idempotent. Prefer
`CREATE OR REPLACE FUNCTION`. Use `DROP FUNCTION IF EXISTS` only when the
signature changes (argument types or return type).

A function referenced by a column `DEFAULT` cannot be dropped while the default
depends on it: PostgreSQL raises `cannot drop function ... because default value
... depends on it`. `CREATE OR REPLACE` updates the body without breaking the
dependency.

When a migration needs a function in a column `DEFAULT` before this file is
loaded, the migration creates the function first. `sqls/functions.sql` then
replaces it with `CREATE OR REPLACE`. The migration copy is a historical
bootstrap, not the source of truth.

A migration that drops or renames a table used by a function here must ship the
matching update of `sqls/functions.sql`, otherwise the next `pnpm migrate` fails
loudly at the `CREATE FUNCTION` step.

## Silencing idempotent NOTICEs

An idempotent `DROP FUNCTION IF EXISTS x` emits a
`NOTICE: function x() does not exist, skipping` when `x` is not yet present
(first load). Those NOTICEs are harmless but noisy.

`src/lib/server/pg.js` installs a pino `onnotice` hook that logs every PostgreSQL
notice at `debug` level. To keep that channel meaningful, silence the _expected_
NOTICEs at the source, scoped to the loading transaction only:

```sql
SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS my_function();

SET LOCAL client_min_messages = notice;

CREATE FUNCTION my_function() RETURNS bigint
LANGUAGE sql
AS $$
    SELECT count(*) FROM users;
$$;
```

`SET LOCAL` applies to the current transaction only — the one opened by
`sql.begin` in `src/migrate.js` — so the value is automatically restored
afterwards. The `CREATE FUNCTION` statements still emit their own NOTICEs.
`CREATE OR REPLACE FUNCTION` does not emit this NOTICE, so the wrapper is only
needed around `DROP` statements.

Do not silence NOTICEs globally: silence the ones you expect, keep the rest.

## Adding a function

1. Uncomment/copy the template at the top of `sqls/functions.sql`.
2. Use `CREATE OR REPLACE FUNCTION`. Keep `DROP FUNCTION IF EXISTS` for
   signature changes only.
3. Wrap the `DROP`s in `SET LOCAL client_min_messages = warning` /
   `... = notice` when they would emit NOTICEs.
4. Prefer `LANGUAGE sql` over `LANGUAGE plpgsql` when the body is declarative
   (see `AGENTS.md` → Database).
5. If the function serves a page render, follow "One stored function per page
   render" below: one JSONB document, named arguments, and an index that serves
   the function's order and filters.
6. Add a `COMMENT ON FUNCTION ...` describing the function.
7. Run `pnpm migrate` twice to confirm it is idempotent and silent.

## One stored function per page render

Rule and rationale:
[ADR 003](../decisions/2026-11_003-single-sql-function-per-page-render.md).

A `load` function that needs several values from the database calls **one** stored
function returning one JSONB document. The JavaScript layer decodes the payload and
does the presentation work only: page arithmetic, hrefs, formatting.

```js
const [row] = await sql.unsafe(
  `SELECT get_mcp_access_log_page_data(
        _user_id => $1::text,
        _from => $2::date,
        _to => $3::date,
        _limit => $4::int,
        _offset => $5::int
    ) AS data`,
  [userId, from, to, PAGE_SIZE, offset],
);

const total = Number(row.data.total);
const rows = row.data.rows;
```

`sql.unsafe()` is required because a tagged template cannot write `_limit => $1`.
All arguments must use the named form: PostgreSQL rejects a positional argument
that follows a named one.

`sql.unsafe()` also sends an unnamed statement, which PostgreSQL always plans on
demand with the real parameter values. This matters for a function that branches on
a parameter (for example direction-guarded `UNION ALL` branches) or that depends on
an index-only count and an early-exit `LIMIT`. A tagged template is prepared under
a name by default, and PostgreSQL may switch to a generic plan after a few
executions.

A function with optional filters relies on that plan-time visibility: a condition
such as `(_from IS NULL OR created_at >= _from)` is folded away when `_from` is
NULL, so the index that serves the `ORDER BY` and the remaining conditions stays
usable.

Filters that need one `ILIKE` per word are built inside the function with
`format('%L')` and run with `EXECUTE`: an array argument filtered with
`bool_and(unnest(...))` cannot use the trigram index (measured 39 ms against 0.5 ms
on the title filter). Never pass an SQL fragment into the function; it receives
typed arguments and quotes them itself.

The rule covers the page data. An auxiliary list (the documents author picker) or
two independent scans whose parallelism matters (the hybrid search candidates) may
stay separate parallel queries: one function would serialize them and lengthen the
render. ADR 003 records those measurements.

Keep the JSON contract small and document it with `COMMENT ON FUNCTION`. Cast
`bigint` columns to text (`id::text`) when the JavaScript layer treats them as
strings: JSON numbers lose precision above 2^53. `timestamptz` values arrive as
strings in the server's `DateStyle` output; when a browser will call `new Date()`
on them, emit an ISO 8601 UTC string with `to_char(created_at AT TIME ZONE 'UTC',
'YYYY-MM-DD"T"HH24:MI:SS"Z"')`.

Give the function's `ORDER BY` and filters an index that serves them. A paginated
view with a filtered or time-ordered predicate usually needs a dedicated index.

Count per-node aggregates through an index on the node id, not with a hash join
over the whole table when the page holds few nodes: the hash build is paid on every
render.

A page function with a recursive LATERAL can push the planner's estimate above
`jit_above_cost` even when it runs in milliseconds; the JIT compilation then costs
more than the query. Set `jit = off` on the function (measured 292 ms against 45 ms
on `?page=2`).

The same rule applies to request middleware: when the session or API token check
needs the user row, join it into the same statement instead of running a second
`SELECT` on `users`.

## Relationship with schema.sql

`sqls/schema.sql` is the hand-written consolidated schema (tables, indexes,
constraints). It is a reference document, **not** executed by `pnpm migrate`.
`sqls/functions.sql` is the executable source of truth for stored functions.
