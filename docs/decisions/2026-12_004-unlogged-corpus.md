---
status: accepted
date: 2026-12-01
decision-makers: Stéphane Klein
ai-assistants: DeepSeek V4.1 Flash (OpenCode Go)
---

# ADR 004 — Treat the derived corpus as unlogged data

## Context and Problem Statement

The project runs on one PostgreSQL instance that carries the corpus, the
embedding indexes and the application data. The goal is to keep the resources
this instance consumes low — CPU, memory, disk I/O, disk space and checkpoint
work — while the page reads stay as fast as they are.

The corpus is the bulk of the data and of the write work: 5,726 nodes, 94,916
chunks and a 741 MiB HNSW (Hierarchical Navigable Small World) index. Every
import and every embedding run writes WAL for the chunks and for the HNSW and
BM25 index maintenance, and the checkpoints then write the full pages again.
Every semantic search updates `query_embedding_cache`, which also writes WAL
and dirties pages.

None of that data needs durability: a re-import rebuilds the corpus from
`contents/` and the embedding sidecars, and the cache refills from the provider.

The application data is different. Users, API tokens, sessions and the MCP audit
log are not derived from the corpus; losing them loses accounts, credentials or
usage history. They must stay crash-safe.

The pages are read-mostly. The write load is the import, the embeddings, the
query cache and the audit log, so the measures target the write path and the
disk footprint rather than the read path.

## Decision Drivers

- Reduce the PostgreSQL instance's resource consumption: WAL bytes and disk
  writes, checkpoint work, HNSW and BM25 maintenance CPU, disk space and cache
  pressure.
- Accept losing the derived corpus on a crash, but not corrupting the database.
- Keep accounts, tokens, sessions and the audit log durable.
- Keep the logical dumps (`dump-prod-db`, `sync-prod-db`) usable.
- Keep the page reads unchanged.
- Keep the change reversible and documented.

## Considered Options

- **A. Unlogged corpus and cache; logged application data; asynchronous commits**
  — `hierarchical_content_nodes`, `content_chunks` and
  `query_embedding_cache` are unlogged; the application writes with
  `synchronous_commit = off`; `fsync` and `full_page_writes` stay on.
- **B. Keep everything logged and tune the WAL only** — larger `max_wal_size`,
  fewer checkpoints, compression; the corpus keeps writing its WAL.
- **C. Disable `fsync` and `full_page_writes` for the cluster** — the fastest
  writes, but a crash can corrupt the whole database, including accounts and
  tokens.
- **D. Make every table unlogged** — no WAL at all, but accounts, tokens and the
  audit log are lost on a crash.

## Decision Outcome

Chosen option: **A**, because it removes the WAL for the high-volume derived data
while keeping corruption off the table for the application data.

`hierarchical_content_nodes`, `content_chunks` and `query_embedding_cache` are
unlogged. `users`, `api_tokens`, `sessions`, `mcp_access_log`, `login_attempts`,
`password_reset_tokens` and `magic_link_tokens` stay logged.

The application connects with `synchronous_commit = off`: a crash loses the last
commits, not the integrity of the cluster. `fsync` and `full_page_writes` stay on.
`wal_compression` is off and `checkpoint_timeout` moves to 30 minutes, because the
remaining WAL is small and compression only costs CPU.

A crash truncates the unlogged tables. The rebuild is `import-books` or
`import-single-documents` from `contents/` with the embedding sidecars; the HNSW
and BM25 indexes rebuild during that import, and the query cache refills on the
next searches. The logical dumps still carry the data; the physical backups and
PITR are not part of the current deployment.

### Consequences

- Good, because the import and the embeddings stop writing WAL for 95,000 chunks
  and the HNSW and BM25 maintenance, and the checkpoints stop writing their full
  pages.
- Good, because the remaining WAL is small: `wal_compression = off` saves CPU and
  fewer checkpoints smooth the I/O peaks.
- Good, because a crash cannot corrupt the application data: it loses the last
  commits and the derived corpus.
- Good, because the logical dumps and the restore path are unchanged.
- Good, because the page reads see no difference.
- Bad, because a crash requires a re-import and an index rebuild, with a service
  interruption until the corpus is back.
- Bad, because the `ALTER TABLE ... SET UNLOGGED` migration rewrites the corpus
  and its indexes; it needs temporary space and a maintenance window.
- Bad, because the audit log and the sessions stay logged: the write saving is
  concentrated on the corpus, not on every table.
- Neutral, because a crash/rebuild drill is now part of the corpus operations.

### Exception: source file links

`content_node_source_files` stays **logged** (ADR 006). The table links a book
root to the EPUB/PDF objects stored in RustFS. Those objects are not rebuilt from
`contents/` once the binaries leave the corpus repository, so the link must
survive a crash. PostgreSQL refuses a permanent table that references an
unlogged table, so the table has no foreign key; it uses the stable root slug as
its reference.

## Pros and Cons of the Options

### A. Unlogged corpus and cache; logged application data

- Good, because it targets the actual WAL volume and keeps the application data
  crash-safe.
- Bad, because the rebuild procedure and its duration become part of the
  operations.

### B. Keep everything logged and tune the WAL only

- Good, because no table loses its crash safety.
- Bad, because the corpus and the HNSW index keep writing WAL on every import and
  embedding run, which is the load this ADR addresses.

### C. Disable `fsync` and `full_page_writes`

- Good, because it is the fastest write path.
- Bad, because a crash can corrupt the whole cluster, accounts and tokens
  included.
- Bad, because it barely helps once the corpus is unlogged.

### D. Make every table unlogged

- Good, because no table writes WAL.
- Bad, because accounts, tokens and the audit history are lost on every crash.

## More Information

- [PostgreSQL CREATE TABLE — UNLOGGED](https://www.postgresql.org/docs/18/sql-createtable.html) —
  the option and its crash behaviour.
- [PostgreSQL ALTER TABLE — SET UNLOGGED](https://www.postgresql.org/docs/18/sql-altertable.html) —
  the conversion applied by `00022_unlogged_corpus.sql`.
- [PostgreSQL Write-Ahead Log configuration](https://www.postgresql.org/docs/18/runtime-config-wal.html) —
  `synchronous_commit`, `fsync`, `full_page_writes`, `wal_compression` and
  `checkpoint_timeout`.
- [PostgreSQL Asynchronous Commit](https://www.postgresql.org/docs/18/wal-async-commit.html) —
  what `synchronous_commit = off` exposes to a crash.
- [PostgreSQL Reliability](https://www.postgresql.org/docs/18/wal-reliability.html) —
  WAL, checkpoints and full-page writes.
- [pgvector HNSW](https://github.com/pgvector/pgvector#hnsw) — the approximate
  nearest-neighbour index.
- [ParadeDB BM25](https://docs.paradedb.com/) — the BM25 index.
- [CloudNativePG — PostgreSQL configuration](https://cloudnative-pg.io/documentation/current/postgresql_conf/) —
  `postgresql.parameters` and `shared_preload_libraries` in the chart.
- [`docs/agents/database.md`](../agents/database.md) — unlogged tables, rebuild
  procedure and the local checks.
- `sqls/migrations/00022_unlogged_corpus.sql` — the table conversion.
- `helm/sklein-bibliography-corpus-indexer/README.md` — the cluster parameters
  and the storage sizing for the conversion.
