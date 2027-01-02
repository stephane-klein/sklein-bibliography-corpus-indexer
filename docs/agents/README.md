# Agent Instructions

Detailed implementation notes for AI coding agents (OpenCode, Claude Code,
etc.). Each file focuses on a specific subsystem — maintenance workflows,
gotchas, edge cases, and context that doesn't fit in
[`AGENTS.md`](../../AGENTS.md).

Unlike the files under [`docs/decisions/`](../decisions/README.md), these
documents do not track the history or rationale of technical choices.
They are **operational snapshots** of how the code currently works.
They should be updated when the corresponding subsystem changes.

No two files should contradict each other — if an agent finds a
discrepancy, it should flag it.

Files are loaded on demand by the agent toolchain.

- [`activity.md`](./activity.md) — consent-gated activity audit: tables, capture, deletion, admin and user pages
- [`agent-documentation.md`](./agent-documentation.md) — where agent rules, skills and reference docs live
- [`api-schemas.md`](./api-schemas.md) — request-body schemas (valibot) shared by the REST API routes and the OpenAPI generator
- [`application-architecture.md`](./application-architecture.md) — the application architecture: label truth, the graph, writes, database schema, naming and SvelteKit forms
- [`cli.md`](./cli.md) — the published corpus CLI package and its import commands
- [`collections.md`](./collections.md) — user collection pages, the imported HTML body and the MCP collection scope
- [`consent.md`](./consent.md) — consent collection: the YAML input, the database configuration, grace, defaults, the banner and the effective contract
- [`costs.md`](./costs.md) — instance cost page: cost ledger aggregates, SQL function and admin page
- [`database.md`](./database.md) — local SQL access through mise tasks, dynamic connection URL and schema overview
- [`error-tracking.md`](./error-tracking.md) — optional Rustrak error tracking: Helm hook, tunnel, data policy and source maps
- [`i18n.md`](./i18n.md) — Paraglide JS i18n implementation details
- [`imports.md`](./imports.md) — import pipeline for books and YouTube videos: sources, five stages, cache, pause/pause now/cancel/resume and confirmation
- [`invitations.md`](./invitations.md) — invitation links, quotas and the moderation queue
- [`jobs.md`](./jobs.md) — asynchronous jobs, claim loop, retries, heartbeat and cron schedules
- [`mcp.md`](./mcp.md) — MCP read-only server, `vectorize()` rewrite and access log
- [`mcp-inspector.md`](./mcp-inspector.md) — local OAuth test of the MCP endpoint with MCP Inspector
- [`node-paradigms.md`](./node-paradigms.md) — JavaScript style in practice, approved exceptions and review questions
- [`opds.md`](./opds.md) — the KOReader OPDS catalog
- [`pages.md`](./pages.md) — instance content from RustFS: pages, slideshows, keys, frontmatter, visibility and footer
- [`sql-functions.md`](./sql-functions.md) — stored functions (`sqls/functions.sql`) reloaded on every migrate
- [`stats.md`](./stats.md) — anonymous traffic page, daily active totals and the `site_daily_stats` snapshots
- [`storage.md`](./storage.md) — RustFS object storage, source file routes, Helm resources and backup
