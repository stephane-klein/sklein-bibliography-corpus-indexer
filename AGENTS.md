# Agent Instructions

## Project Context

Index a bibliography corpus and expose full-text and semantic search to RAG pipelines.

## Language Policy

- **All project content must be in English**: source code, comments, commit messages, and documentation.
- **Human conversations in OpenCode remain in French**.

## Package Manager Policy

- Always use `pnpm` for installing, adding, and removing packages.
- Never use `npm` or `yarn`.

## Code Quality

This project uses **ESLint** with `eslint-plugin-svelte` for linting and
**Prettier** with `prettier-plugin-svelte` for formatting:

- `pnpm lint` — check for code issues
- `pnpm format` — auto-format code
- `pnpm check` — run both (format check + lint)

Configuration: `eslint.config.js`, `prettier.config.js`

## Application Architecture

**The label must be true.** The URL names a page, the route directory mirrors the
URL, the table names the data, the function names the operation. A label that
promises something the code does not do is a defect, even when the code works.

- Organize by visible feature, never by technical layer. A page owns its
  components and helpers in `_components/` next to the route. `src/lib/` is for
  code several pages share.
- No Clean Architecture, no hexagonal architecture, no tactical DDD, no ORM, no
  service layer, no repository, no DTO, no mapper, no dependency injection, no
  database mock.
- A write stays in the route handler when it is one statement with one caller. It
  becomes a stored function when several statements must commit together, when
  several callers share it, or when it builds a page render's document.
- Declare every side effect in the schema: a cascade, a trigger, a generated
  column.
- Keep table and column names literal. A query builder may assemble filter
  clauses; never build an identifier from data.

Read `docs/agents/application-architecture.md` before changing the database, the
route layout or the write path. Rationale:
[ADR 008](docs/decisions/2026-12_008-application-architecture.md).

## CLI Package

The corpus commands live in `packages/cli`, published on npm as
`@stephane-klein/sklein-bibliography-corpus-indexer-cli` with the binary
`sklein-bibliography-corpus-indexer`:

- `generate-sidecars`
- `generate-embeddings`
- `migrate-corpus`
- `reindex-bm25`
- `import-single-documents`
- `import-books`

They are no longer scripts under `src/`. The package owns the former
`src/lib/server/` modules `book-loader.js`, `book-tree.js`,
`embedding-import.js` and `embeddings-file.js`; the application only keeps
`logger.js`.

Rules:

- Run a command with `sklein-bibliography-corpus-indexer <command> [path]`.
  The root package depends on the workspace package, so `pnpm install` links the
  command into `node_modules/.bin`, and mise puts that directory on the `PATH`.
  In a shell without mise, use `pnpm exec sklein-bibliography-corpus-indexer`.
  There are no mise tasks for these commands.
- `<path>` is required for every command except `reindex-bm25`, which targets the
  whole database. The path is resolved against the current directory. It must
  land inside a directory named `contents`, found by walking up from the path.
  `--contents-dir` overrides the search. Do not reintroduce a default path.
- The anchor for `manifest.source_file` and `markdown_source_file` is the
  `contents/` directory. Changing it invalidates existing sidecars and database
  rows.
- `import-single-documents` must keep refusing paths under `books/`.
- A book directory is a directory with a `config.yaml` and a `markdown/`
  directory. The root node title comes from `config.yaml.title`. `import-books`
  builds the tree from the Markdown file paths and the `00-index.md` pages; it
  never reads `toc.yaml`, which is only input for `epub-to-markdown`.
- `import-books` uploads the top-level `.epub` and `.pdf` files of each book
  through the admin API. It never talks to RustFS directly.
  `--skip-source-files` disables the upload. See
  [`docs/agents/storage.md`](docs/agents/storage.md).
- Do not add application code to the CLI package, and do not import
  `$lib/server/...` from it: the package is published without the application.
- There is no build step; `files` publishes `src/` as-is.
- Tests live in `packages/cli/test/` and run with `pnpm test` inside
  `packages/cli`. The root `pnpm test` runs only the application tests.
- Lint and format come from the root configuration; `packages/cli` has no
  ESLint or Prettier config of its own.
- Publish with `mise run publish-to-npmjs` from `packages/cli`, after bumping
  `version` in `packages/cli/package.json`. The task lives in
  `packages/cli/mise.toml`.

Architecture decision: see
[`docs/decisions/2026-11_002-cli-package.md`](docs/decisions/2026-11_002-cli-package.md).

## Database

This project uses **PostgreSQL** as its database, accessed directly with raw SQL — **no ORM**.

SQL queries are executed using the [`postgres`](https://github.com/porsager/postgres) library (package name: `postgres`).

Migrations are managed by [`postgres-shift`](https://github.com/porsager/postgres-shift) and located in `sqls/migrations/`.

The complete schema (consolidated) is written by hand in `sqls/schema.sql`.

Stored functions live in `sqls/functions.sql`, which is **reloaded in full on every
`pnpm migrate`** (outside the versioned migration history). Keep it idempotent:
prefer `CREATE OR REPLACE FUNCTION`; use `DROP FUNCTION IF EXISTS` only when the
signature changes, because a function referenced by a column `DEFAULT` cannot be
dropped while the default depends on it. See
[`docs/agents/sql-functions.md`](docs/agents/sql-functions.md).

When adding stored functions, prefer pure `LANGUAGE sql` over `LANGUAGE plpgsql`
whenever the body is declarative (a plain sequence of DML/SELECT statements, no
control flow). Reserve `LANGUAGE plpgsql` for functions that genuinely need
procedural features: `IF`, loops, `RAISE EXCEPTION`, dynamic SQL (`EXECUTE`), or
`SELECT ... INTO` variables.

Every page render that needs several values from the database must be served by a
single stored SQL function returning one JSONB document built with CTEs — one
round-trip per render. See
[`docs/decisions/2026-11_003-single-sql-function-per-page-render.md`](docs/decisions/2026-11_003-single-sql-function-per-page-render.md).

Call a stored function with PostgreSQL's named-argument notation:

```sql
SELECT get_mcp_access_log_page_data(
    _user_id => $1::text,
    _from => $2::date,
    _to => $3::date,
    _limit => $4::int,
    _offset => $5::int
)
```

All arguments must use the named form — PostgreSQL rejects a positional argument
that follows a named one. A tagged template cannot express this notation, so these
calls use `sql.unsafe(sql, params)`. `sql.unsafe()` sends an unnamed statement,
which PostgreSQL always custom-plans; a function whose body branches on a
parameter value, or that relies on an index-only count or an early-exit `LIMIT`,
needs that plan-time visibility.

Build filter conditions inside the function from typed arguments and quote every
value with `format('%L')`; never pass an SQL fragment into it. A function that
needs one `ILIKE` per word to keep a trigram index uses `EXECUTE` for that reason.

An auxiliary list or two independent scans may stay separate parallel queries when
serializing them into the page function would add their duration to the render;
see ADR 003.

### Local database access

Use the `execute-read-sql` mise task for every database query. Do not call
`psql` directly, and never guess the connection URL:

```bash
mise run execute-read-sql -- "SELECT id, slug, title FROM hierarchical_content_nodes ORDER BY id DESC LIMIT 5"
```

The container publishes a random host port. The task reloads
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL` from the running container
on every run, so the URL is always current. It runs one read-only statement
with a 15-second timeout; add a `LIMIT` to every broad query.

Use `execute-write-sql` only when the user explicitly asks for a write:

```bash
mise run execute-write-sql -- "UPDATE ..."
```

Production dumps: `mise run size-prod-db`, `mise run dump-prod-db`,
`mise run import-prod-db` and `mise run sync-prod-db`. The CNPG coordinates
come from `mise.local.toml`, which is git-ignored. See the same document for
the restore caveats.

See [`docs/agents/database.md`](docs/agents/database.md) for the connection
details, the schema overview and troubleshooting.

### Derived data

The corpus tables (`hierarchical_content_nodes`, `content_chunks`,
`content_node_sources`, `query_embedding_cache`) are unlogged: a crash
truncates them and an import from `contents/` and the embedding sidecars
rebuilds them. The application data (`users`, `api_tokens`, `sessions`,
`mcp_access_log`, `login_attempts` and the reset/magic-link tokens) must stay
logged. New corpus tables are unlogged; user or configuration data must not be.

`content_node_source_files` is the exception: it is logged, has no foreign key
to the unlogged node table, and uses the stable root book slug. It links a book
to its EPUB/PDF objects in RustFS, which cannot be rebuilt from `contents/` once
the binaries leave the repository. See
[`docs/decisions/2026-12_006-rustfs-object-storage.md`](docs/decisions/2026-12_006-rustfs-object-storage.md).

The application connects with `synchronous_commit = off`; `fsync` and
`full_page_writes` stay on. See
[`docs/decisions/2026-12_004-unlogged-corpus.md`](docs/decisions/2026-12_004-unlogged-corpus.md)
and [`docs/agents/database.md`](docs/agents/database.md).

## Example / Scaffolding Files

The following files are examples meant to be replaced with your actual project code:

- `sqls/migrations/00001_initial/` — example migration (kept for numbering; `00015_drop_contacts.sql` drops the sample table)
- `sqls/seeds/00002_users.sql` — demo account (`alice@example.com` / `password123`)
- `sqls/schema.sql` — example consolidated schema

These files are marked with comments (`-- Example`) at the top. Replace or remove them as needed.

> **Remove this entire section once the example files have been replaced or deleted.**

## SvelteKit

This project uses **SvelteKit 3** with `@sveltejs/adapter-node` for SSR.

### Standalone endpoints and authentication

Endpoints under `(api)/` — and any other `+server.js` route outside the
`(private)` group — are **not** covered by the `(private)/+layout.server.js`
guard. Every handler that requires an authenticated user must call
`requireUser(event)` from `#lib/server/require-user.js` before doing any work:

```js
const authError = requireUser(event);
if (authError) return authError;
```

`requireUser` returns either a `401` `application/problem+json` response (built
by `#lib/server/problem.js`) or `null`. Do not hand-roll the `event.locals.user`
check inline.

The OPDS routes are the exception. KOReader sends HTTP Basic, not a session
cookie or a Bearer token. `GET /opds`, `/opds/books` and `/opds/download/...`
call `requireOpdsUser(event)` from `#lib/server/opds-auth.js`. It accepts a
session, a Bearer token or the account email and password, and returns either
`{ user }` or `{ response }` with the `WWW-Authenticate` header. See
[`docs/agents/opds.md`](docs/agents/opds.md).

`GET /opds` also serves a public HTML documentation page. SvelteKit returns the
page when the request accepts `text/html`, and the Atom feed otherwise. Both
responses set `Vary` to `Origin, Accept`, so a cache must key on the header. The page is
public on purpose; the feed keeps the Basic authentication.

### Library code layout

Library code is split by where it is allowed to run:

- `src/lib/server/` — **server-only** code (DB access via `postgres`, auth,
  mailer, `node:` APIs, `process.env`, secrets, ...), imported via
  `#lib/server/...`. SvelteKit enforces this at build time: its
  `vite-plugin-sveltekit-guard` throws
  `Cannot import $lib/server/... into code that runs in the browser` if a client
  entrypoint (a Svelte component, a universal `load`, a client/universal hook)
  imports one. This is a security guarantee — never place server-only code
  anywhere else.
- `src/lib/shared/` — **pure / isomorphic** modules (no Node, DB, or environment
  access) needed from BOTH the server and client Svelte components, imported via
  `#lib/shared/...`. If a module has to be importable by a client component, it
  must be pure (no `node:` imports, no DB, no `process.env`) and belong here.
- `src/lib/client/` — **client-only** Svelte components, imported via
  `#lib/client/...`.

`src/lib/backend/` is **forbidden**: it no longer exists, never create it and
never import from it. When adding a new module, decide its home up front:
server-only → `src/lib/server/`, isomorphic/pure → `src/lib/shared/`,
client-only component → `src/lib/client/`.

### Container build (multi-stage)

The `Containerfile` uses a two-stage build:

1. **Stage 1 (`build`)** — installs all deps, runs `pnpm build`
2. **Stage 2 (production)** — installs only prod deps, copies `build/`, `src/db.js`, `src/logger.js`, `src/migrate.js`, `src/seed.js`, and `sqls/`

The production image runs `node /app/build/index.js` via the `serve` command in `entrypoint.sh` (which also runs migrations before starting the server).

## Node.js Paradigms

### Code style

- Inline simple logic: prefer inline expressions over extracting helper functions for trivial operations (e.g., single `await sql` calls).
- Extract functions only when code reuse, readability, or testability genuinely benefits.

### Functional style

- Prefer chaining `.map()`, `.filter()`, `.reduce()`, `.forEach()` over imperative loops.
- Avoid intermediate variables without semantic value (_expression-oriented_):
  prefer `getMonths().map(...)` to `const months = getMonths(); months.map(...)`.
  Prefer `(await Promise.all(...)).forEach(...)` to `const results = []; for (...)`.
  If a step is complex, prefer a comment over a superfluous variable.
- Avoid mutations: no `.push()` in a loop if `.map()` suffices (_immutability_).

### Import naming

When a module exports generic names (e.g., `runWithMetrics`, `summarize`) that
only make sense within the module's domain, use `as` at the import site to make
the domain explicit:

```js
import { runWithMetrics as runWithPgMetrics, summarize as summarizePgMetrics } from "#lib/server/pg-metrics.js";
```

### To avoid

- Tacit programming / point-free style: always explicitly name function arguments.
  Prefer `[1,2,3].map(n => add1(n))` to `[1,2,3].map(add1)`.

## OpenAPI Spec Sync

The OpenAPI specification is dynamically generated in
`src/routes/(api)/api/v1/openapi.json/+server.js`.

**Any change to request/response schemas in route handlers must be reflected
here too.** The Scalar API reference UI at `/api/reference` consumes this spec.

## i18n — Paraglide JS

This project uses **Paraglide JS** (`@inlang/paraglide-js`) for
internationalization.

- Translation files: `messages/en.json` and `messages/fr.json`
- Usage in Svelte components:
  ```svelte
  <script>
    import { m } from "#lib/paraglide/messages.js";
  </script>

  <h1>{m.welcome_title()}</h1>
  ```

**Whenever you create or modify a page/component with user-facing text:**

1. Add all new keys to `messages/en.json` (English source) and `messages/fr.json`
   (French translation)
2. Replace hardcoded strings with `{m.key_name()}` calls
3. Run `pnpm build` to regenerate the compiled message functions in
   `src/lib/paraglide/`

Key naming convention: use prefix per page/section (e.g., `login_title`,
`login_email_label`, `dashboard_welcome`).

**Documentation exception**: long-form documentation pages may keep their prose
in locale-specific Svelte components colocated with the route (for example
`page.fr.svelte` and `page.en.svelte`) instead of Paraglide messages. The route
`+page.svelte` selects the component with `getLocale()`. Paraglide still handles
the surrounding UI: navigation, footer and locale switcher. This keeps
paragraphs, inline code and links readable in one file per language.

**Implementation details** (cookie management, AsyncLocalStorage nesting, httpOnly
pitfall, email templates, login flows): see `docs/agents/i18n.md`.

**Architecture decision**: see [`docs/decisions/2026-07_001-paraglide-i18n.md`](docs/decisions/2026-07_001-paraglide-i18n.md).

## Supplementary Documentation

- [`docs/agents/`](docs/agents/) — operational snapshots of subsystems (loaded on demand by the agent), including [`database.md`](docs/agents/database.md) for local SQL access,
  [`mcp.md`](docs/agents/mcp.md) for the MCP read-only server,
  [`storage.md`](docs/agents/storage.md) for the RustFS object storage and
  [`opds.md`](docs/agents/opds.md) for the KOReader OPDS catalog
- [`docs/decisions/`](docs/decisions/) — architecture decision records
- `.opencode/skills/new-decision/` — skill for creating new decision records

## Documentation Maintenance

Remove from this file any section or reference that becomes obsolete after file deletions or structural changes. Keep AGENTS.md up to date.
