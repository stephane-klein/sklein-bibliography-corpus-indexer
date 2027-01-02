# Local Database Access

## Why the connection URL is dynamic

`compose.yaml` publishes PostgreSQL on `5432` without a fixed host port:

```yaml
ports:
  - 5432
```

Podman therefore picks a free host port, and the port changes when the
container is recreated. `scripts/load_postgres_variables.sh` reads the current
port and credentials from the running container, then exports
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL`. `mise.toml` sources that
script from `[env]._.source`, so every `mise run` sees a fresh URL.

Do not hardcode the URL in a script or an editor configuration.

## Tasks

`execute-read-sql` runs one statement in a read-only transaction:

```bash
$ mise run execute-read-sql -- "SELECT ..."
```

`scripts/execute-sql.sh` sets:

- `default_transaction_read_only=on`
- `statement_timeout=15000`
- `lock_timeout=5000`
- `paradedb.planner_warnings=off`

The SQL argument travels through the `usage_sql` environment variable, so single
quotes, double quotes and newlines are safe.

`execute-write-sql` runs the same command without the read-only setting. Use it
only when a write is intended:

```bash
$ mise run execute-write-sql -- "UPDATE ..."
```

`enter-in-pg` opens an interactive `psql` session with the same URL.

When `scripts/execute-sql.sh` is called directly, it re-executes itself through
`mise exec` once, so the project environment is loaded even outside a mise task.

## Database tests

`pnpm test:db` runs the database tests in a separate local database. The
runner appends `_test` to the database name in
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL`, for example `postgres_test`.

The runner drops and recreates that test database on every run. It loads the
migrations with `src/migrate.js`, then runs the test files against the test
database. It does not load the development seeds. The development database and
its running worker stay out of the tests.

The runner refuses a non-local host. It also refuses a target database name
that does not match the `_test` naming rule or exceeds the 63-character
PostgreSQL identifier limit. These checks run before any `DROP DATABASE` or
`CREATE DATABASE` statement.

## Error messages

- `PostgreSQL is not reachable`: the container is stopped, or the environment
  script could not read its port. Run `pitchfork start postgres`.
- `permission denied for ...`: a write ran through `execute-read-sql`.
- `canceling statement due to statement timeout`: the query ran longer than
  15 seconds. Add a `LIMIT`, narrow the `WHERE` clause, or use `enter-in-pg`.

## Role and safety

The task connects with the application role (`postgres` in the local compose
stack). The read-only setting is a guard rail, not a security boundary: a
superuser can still turn it off inside the statement. Use `execute-write-sql`
only when a write is intended.

## Database cursors

`src/lib/server/pg.js` records query durations through the `postgres:query`
diagnostics channel, so every query is measured: tagged templates, `unsafe()`,
`file()`, `forEach()`, `cursor(rows, fn)` and the async iterator form
(``for await (const rows of sql`...`.cursor())``).

For batched processing, return `sql.CLOSE` from the `cursor(rows, fn)` callback
to stop early.

## Unlogged corpus and rebuild

`hierarchical_content_nodes`, `content_chunks`, `content_node_sources` and
`query_embedding_cache` are unlogged (ADR 004). The application data stays
logged: `users`, `api_tokens`, `sessions`, `mcp_access_log`, `login_attempts`,
`password_reset_tokens`, `magic_link_tokens`, `collections`, `collection_items`,
`consent_config_versions`, `consent_answers`, `user_activity`,
`consent_activity`, `activity_visits`, `activity_presence`, `activity_days`,
`activity_admin_views`, `jobs`, `scheduled_tasks`, `model_prices`,
`cost_entries`, `imports`, `import_stages`, `site_daily_stats`,
`documents_search_events`, `document_access_daily_stats`,
`document_reading_daily_stats`, `user_document_access_daily_stats` and
`user_document_reading_daily_stats`.

`content_node_source_files` stays logged too, as an exception (ADR 006). It
links a book to its EPUB/PDF objects in RustFS. A permanent table cannot
reference an unlogged table, so it has no foreign key; it uses the stable root
book slug.

A crash truncates the unlogged tables. After a crashed container or node, import
the corpus again:

```bash
$ sklein-bibliography-corpus-indexer import-books contents/books
```

The command rebuilds the nodes, the chunks and the HNSW and BM25 indexes from
`contents/` and the embedding sidecars; the query cache refills on the next
semantic searches. A source that declares a `nanoid` in its frontmatter, or in
`config.yaml` for a book root, keeps that nanoid across the rebuild. A source
without one gets a new nanoid, so a link built from the old value stops working.
The import needs the admin URL and token
(`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_URL` and
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_TOKEN`) or the CLI flags. The admin token
attributes imported nodes to the active administrator named by
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_EMAIL`. Migration 00054 assigns the
nodes that already existed to the first active administrator, ordered by
`created_at` then `id`.

`hierarchical_content_nodes.owner_user_id`, `verified_at` and
`verified_by_user_id` also live on the unlogged table. A crash truncates the
nodes and these columns, so owners are assigned again by a re-import and
verification statuses are lost.

Check the persistence mode:

```bash
$ mise run execute-read-sql -- "SELECT relname, relpersistence FROM pg_class WHERE relname IN ('hierarchical_content_nodes', 'content_chunks', 'content_node_sources', 'query_embedding_cache', 'content_node_source_files')"
```

`u` means unlogged, `p` means logged. The four corpus tables should be `u`;
`content_node_source_files` should be `p`.

The application connects with `synchronous_commit = off`; `fsync` and
`full_page_writes` stay on, so a crash loses the last commits but not the
integrity of the cluster. The chart turns `wal_compression` off and sets
`checkpoint_timeout` to 30 minutes. The logical `dump-prod-db` and `sync-prod-db`
dumps still carry the unlogged data.

The application connection also sets `jit = off`: its queries are short, and the
compilation costs more than it saves. It sets `hnsw.ef_search = 200` and
`hnsw.iterative_scan = relaxed_order`, so a vector search examines 200 candidates
instead of the 40 pgvector returns by default, even behind a filter. The MCP
reader keeps the JIT for the user SQL and repeats both HNSW settings; it also
carries its own `application_name`. Both connections use `idle_timeout = 30`.

## Production dump and restore

Production is a CloudNativePG cluster. The scripts read its coordinates from
the environment:

- `CNPG_NAMESPACE` — Kubernetes namespace of the cluster.
- `CNPG_CLUSTER` — CloudNativePG cluster name.
- `CNPG_DATABASE` — database name; it defaults to the cluster name.

Set them in `mise.local.toml` at the repository root. This file is git-ignored,
so the production coordinates do not appear in the repository:

```toml
[env]
CNPG_NAMESPACE = "<namespace>"
CNPG_CLUSTER = "<cluster>"
```

The dump tasks run `pg_dump` inside the primary pod as the `postgres`
superuser, over the local socket, so no production password is needed and the
client version matches the server. The dump is streamed to a timestamped file
in `dumps/`, in custom format:

```text
dumps/prod-db-20261130-223000.dump
```

| Task                      | Purpose                                                                                          |
| :------------------------ | :----------------------------------------------------------------------------------------------- |
| `mise run size-prod-db`   | Read-only report: database size, WAL size, largest tables and indexes.                           |
| `mise run dump-prod-db`   | Stream a timestamped custom-format dump to `dumps/`.                                             |
| `mise run import-prod-db` | Restore a chosen dump into the local `postgres` database (destructive), then run `pnpm migrate`. |
| `mise run sync-prod-db`   | Dump to `dumps/`, then restore that dump.                                                        |

`mise run import-prod-db` with no argument lists the dumps in `dumps/`, newest
first, and asks which one to restore. Pass a path to skip the prompt:

```bash
$ mise run import-prod-db -- dumps/prod-db-20261130-223000.dump
```

`mise run sync-prod-db` captures the path printed by the dump task and passes
it to the import task, so it never prompts.

`kubectl cnpg status` reports the PVC size in its `Size` field, not the
logical database size. The PVC also contains WAL, indexes and free space. A
logical dump does not contain WAL or index contents; `pg_restore` rebuilds the
indexes, including the ParadeDB BM25 indexes and the pgvector HNSW index.

The local restore uses `--clean --if-exists --no-owner --no-privileges` because
the production objects are owned by the production application role, which does
not exist locally. `pnpm migrate` then aligns the schema with the local code and
recreates the MCP reader grants.

The dump contains production users, password hashes, token hashes and MCP audit
logs. The dump script creates it with `umask 077` under `dumps/`, which is
git-ignored. Delete old dumps when they are no longer needed.

The local image must provide the same extensions as production: use
`paradedb/paradedb:0.26.6-pg18`, which bundles PostgreSQL 18, `pg_search` and
pgvector. A plain `postgres:18` image cannot restore the BM25 indexes or the
`vector(1024)` columns.

## Schema overview

- `hierarchical_content_nodes` — one row per content node: a work or part
  without a Markdown file, a Markdown-backed section, or a derived node.
  `parent_id`, `depth` and `position` describe the tree. `content` is the
  source of truth; `content_fr` and `content_en` are generated fields used by
  the single BM25 index (French and English stemmers). `derivative_kind` and
  `derivative_variant` describe a derived node; both are `NULL` for a source
  document or book. `owner_user_id` is the account that imported the node;
  `verified_at` and `verified_by_user_id` record when its owner marked it
  verified. These three columns are lost when the unlogged table is truncated.
- `content_node_sources` — one row per source of a derived node. `role` says
  how the source participates (`primary`, `secondary`, `compared`);
  `position` orders the sources.
- `content_chunks` — one row per paragraph, with `embedding vector(1024)`;
  `quote_kind` (`exergue` or `citation`) and `quote_attribution` mark quoted
  speech.
- `content_chunks.content_node_id` references `hierarchical_content_nodes.id`.
- `content_node_source_files` — one row per EPUB/PDF source file of a root book
  node: `node_slug`, `object_key`, `file_name`, `content_type`, `byte_size` and
  `sha256`. The table is logged and has no foreign key (ADR 006).
- `collections` — one row per user-curated collection page: owner, slug, nanoid,
  title and `body_html`. The table is logged user data.
- `collection_items` — one row per book or document a collection presents. It
  stores `node_slug`, not a node identifier, because the corpus is unlogged and
  its nanoid changes on a re-import. The table has no foreign key to
  `hierarchical_content_nodes` for that reason.
- `model_prices` — current price per provider, model and billing basis, with
  source `models.dev`, `litellm` or `manual`. The daily `pricing.refresh` job
  updates source rows and never overwrites `manual` rows. A transcription model has
  a price per minute of audio.
- `imports` — one uploaded EPUB or PDF book source and its pipeline state:
  owner, source metadata and object key, root nanoid and slug, stage options,
  pause, pause now and confirmation fields.
- `import_stages` — seven rows per import (positions 1 to 7): state, cache key,
  artifact prefix, result JSONB and dates. Disabled stages are `skipped`.
- `cost_entries` — append-only ledger of paid provider calls, with frozen
  prices, token counts, audio duration and `amount_usd`. `user_id` is the attributed account;
  `import_id` and `stage_id` link an import call when present.
- `sqls/schema.sql` is the consolidated schema; `sqls/migrations/` is the
  versioned history.

Useful queries:

```sql
SELECT count(*) FROM hierarchical_content_nodes;
SELECT id, slug, title FROM hierarchical_content_nodes ORDER BY id DESC LIMIT 10;
SELECT slug, depth, position, parent_id, title
  FROM hierarchical_content_nodes
 ORDER BY depth, position
 LIMIT 20;
SELECT count(*) FROM content_chunks WHERE embedding IS NOT NULL;
```

Run `mise run execute-read-sql -- "\dt"` to list every table, and
`mise run execute-read-sql -- "\d hierarchical_content_nodes"` to show the
columns, indexes and constraints of one table.
