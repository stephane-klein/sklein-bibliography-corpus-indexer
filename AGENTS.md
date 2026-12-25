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

ESLint (`eslint.config.js`) and Prettier (`prettier.config.js`) own style.
`pnpm lint` checks, `pnpm format` rewrites, `pnpm check:agents` checks the agent
documentation invariants, and `pnpm check` runs all three.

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
`sklein-bibliography-corpus-indexer`. Read
[`docs/agents/cli.md`](docs/agents/cli.md) before changing the CLI package or an
import path.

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
`psql` directly. See [`docs/agents/database.md`](docs/agents/database.md) for
the tasks, the dynamic URL, production dumps and the unlogged corpus caveats.

## Example / Scaffolding Files

The following files are examples meant to be replaced with your actual project code:

- `sqls/migrations/00001_initial.sql` — example migration (kept for numbering; `00015_drop_contacts.sql` drops the sample table)
- `sqls/seeds/00002_users.sql` — demo account (`alice@example.com` / `password123`)
- `sqls/schema.sql` — example consolidated schema

These files are marked with comments (`-- Example`) at the top. Replace or remove them as needed.

> **Remove this entire section once the example files have been replaced or deleted.**

## SvelteKit

This project uses **SvelteKit 3** with `@sveltejs/adapter-node` for SSR.
Form actions that keep the page in place use the `enhance()` attachment; see
[`docs/agents/application-architecture.md`](docs/agents/application-architecture.md#forms).

### Standalone endpoints and authentication

Endpoints under `(api)/` — and any other `+server.js` route outside the
`(private)` group — are **not** covered by the `(private)/+layout.server.js`
guard. Every handler that requires an authenticated user must call
`requireUser(event)` from `#lib/server/auth/require-user.js` before doing any work:

```js
const authError = requireUser(event);
if (authError) return authError;
```

`requireUser` returns either a `401` `application/problem+json` response (built
by `#lib/server/problem.js`) or `null`. Do not hand-roll the `event.locals.user`
check inline.

The OAuth protocol endpoints under `(oauth)` authenticate the client with PKCE
or a client secret, not `requireUser`; `/mcp/readonly` accepts their Bearer token.
The OPDS routes are the other exception: KOReader sends HTTP Basic.
`GET /opds`, `/opds/books` and `/opds/download/...` call `requireOpdsUser(event)`
from `#lib/server/opds-auth.js`; see [`docs/agents/opds.md`](docs/agents/opds.md).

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

The `Containerfile` uses a two-stage build. Stage 1 installs all deps and runs
`pnpm build`; stage 2 installs only prod deps and copies `build/`, `src/`,
`sqls/` and `entrypoint.sh`. The production image runs `node /app/build/index.js`
via the `serve` command in `entrypoint.sh`, which also runs migrations.

## Node.js Paradigms

Before writing or refactoring JavaScript, read
[`docs/agents/node-paradigms.md`](docs/agents/node-paradigms.md). It holds the
rules, the before/after examples, the approved exceptions and the review
questions.

- Compose instead of looping: use `map`, `filter`, `reduce` or `flatMap`.
- Do not mutate: no `.push()` when `map()` builds the value.
- Name every callback argument and every binding that carries meaning.
- Separate the decision from the effect; see `planApiTokenChange()` and
  `planUserSync()`.
- Inline single-use bindings and helpers; extract a function when it is reused or
  makes the code testable. Build multi-line text with the `dedent` tag.
- Write multi-column SQL lists one column per line.

`pnpm check` and `pnpm test` pass. For a refactor, the diff changes no observable
behavior.

## OpenAPI Spec Sync

The OpenAPI specification is dynamically generated in
`src/routes/(api)/api/v1/openapi.json/+server.js`.

**Any change to request/response schemas in route handlers must be reflected
here too.** The Scalar API reference UI at `/api/reference` consumes this spec.

## i18n — Paraglide JS

User-facing text goes through Paraglide JS (`@inlang/paraglide-js`). Add every new key to `messages/en.json` and `messages/fr.json`, call it with `m.key_name()`, then run `pnpm build` to regenerate `src/lib/paraglide/`. Prefix keys per page or section (`login_title`). Long-form documentation pages are the exception: one component per language, selected with `getLocale()`. See [`docs/agents/i18n.md`](docs/agents/i18n.md) and [ADR 001](docs/decisions/2026-07_001-paraglide-i18n.md).

### UI copy voice

Page titles and navigation labels are neutral nouns without possessives: `Consentements et réponses`, `Applications connectées`, `Profil`. Text addressed to the user uses the second person: `vous`, `votre`, `vos`. Do not write `Mon` or `Mes` in the interface. When a message quotes a page title, use the exact neutral title. English follows the same rule: neutral titles and labels, then `you` and `your` in the text. The application name `Sklein Bibliography Corpus Indexer` is a brand and is not affected.

## Consent collection

The consent configuration is synchronized from the YAML file mounted at
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_CONSENT_CONFIG` into
`consent_config_versions`; the answers live in `consent_answers`. The private
area, the MCP API and the OPDS routes are gated by `consentHandle` in
`src/hooks.server.js` and by `requireOpdsUser`. A new account from signup or
invitation acceptance first lands on `/consent/welcome`, which requires an
answer to every required consent; `users.consent_welcome_completed_at` records
the one-time step. The consent text is the controlled exception to the Paraglide
rule: it comes from the YAML and is resolved per locale. The `access_visibility` consent drives the activity audit (`/admin/activity`, `/admin/users/[id]/activity`, `/my/activity`): presence is written only at the level the user chose. Read [`docs/agents/consent.md`](docs/agents/consent.md) and [`docs/agents/activity.md`](docs/agents/activity.md) before changing the consent or the activity tables.

## Supplementary Documentation

Agent knowledge is split into three layers: `AGENTS.md` for always-on rules,
`.agents/skills/` for procedures, and `docs/agents/` for reference. Architecture
decisions live in `docs/decisions/`. See
[`docs/agents/agent-documentation.md`](docs/agents/agent-documentation.md). Job handlers must be idempotent; the web process starts a worker only with `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_WORKER_MODE=in-process`; the nominal worker is `entrypoint.sh worker`. See [`docs/agents/jobs.md`](docs/agents/jobs.md).

- [`docs/agents/`](docs/agents/) — operational snapshots of subsystems, loaded on demand
- [`docs/agents/error-tracking.md`](docs/agents/error-tracking.md) — optional Rustrak error tracking: hook, tunnel, data policy and source maps
- [`docs/decisions/`](docs/decisions/) — architecture decision records
- [`.agents/skills/new-decision/`](.agents/skills/new-decision/) — skill for creating new decision records
- [`instances/AGENTS.md`](instances/AGENTS.md) — local working copies of deployment repositories; read it and the instance `AGENTS.md` before touching one.
- To change the agent configuration, load the `agent-config-change` skill.

## Documentation Maintenance

Remove from this file any section or reference that becomes obsolete after file deletions or structural changes. Keep AGENTS.md up to date.
