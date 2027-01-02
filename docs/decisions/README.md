# Architecture Decision Records

Key architectural decisions in this project. Each record describes the
context, options considered, and the chosen approach, following the
[MADR](https://adr.github.io/madr/) convention.

Files are named `YYYY-MM_NNN-short-description.md` where `YYYY-MM` is the
decision month and `NNN` is a zero-padded sequence number.

- [`2026-07_001-paraglide-i18n.md`](./2026-07_001-paraglide-i18n.md) — Internationalization with Paraglide JS
- [`2026-11_002-cli-package.md`](./2026-11_002-cli-package.md) — Publish the corpus CLI as a workspace package
- [`2026-11_003-single-sql-function-per-page-render.md`](./2026-11_003-single-sql-function-per-page-render.md) — One stored SQL function (CTE + JSON) per page render
- [`2026-12_004-unlogged-corpus.md`](./2026-12_004-unlogged-corpus.md) — Treat the derived corpus as unlogged data
- [`2026-12_005-document-citation-anchors.md`](./2026-12_005-document-citation-anchors.md) — Chunk anchors for document citations
- [`2026-12_006-rustfs-object-storage.md`](./2026-12_006-rustfs-object-storage.md) — Store book source files in RustFS object storage
- [`2026-12_007-agent-documentation-layers.md`](./2026-12_007-agent-documentation-layers.md) — Three layers for agent instructions
- [`2026-12_008-application-architecture.md`](./2026-12_008-application-architecture.md) — Application architecture: URL and database schema rather than technical layers
- [`2026-12_009-oauth-2-1-mcp-authorization.md`](./2026-12_009-oauth-2-1-mcp-authorization.md) — OAuth 2.1 authorization for the MCP endpoint
- [`2026-12_010-video-timecodes.md`](./2026-12_010-video-timecodes.md) — Video timecodes in transcripts
- [`2026-12_011-activity-audit.md`](./2026-12_011-activity-audit.md) — Consent-gated activity audit with visits, presence slots and daily counts
- [`2026-12_012-postgresql-job-queue.md`](./2026-12_012-postgresql-job-queue.md) — PostgreSQL-backed job queue and cron scheduler
- [`2026-12_013-import-pipeline.md`](./2026-12_013-import-pipeline.md) — Import pipeline in PostgreSQL and RustFS
- [`2026-12_014-generic-job-batches.md`](./2026-12_014-generic-job-batches.md) — Generic job batches and parallel import stages
- [`2026-12_015-rustrak-error-tracking.md`](./2026-12_015-rustrak-error-tracking.md) — Rustrak error tracking through official Sentry SDKs and a Helm hook
- [`2026-12_016-pdf-page-vision.md`](./2026-12_016-pdf-page-vision.md) — Convert PDF books with one vision call per page
- [`2027-01_017-epub-block-labels.md`](./2027-01_017-epub-block-labels.md) — Label every block of an EPUB with a model
- [`2027-01_018-youtube-video-imports.md`](./2027-01_018-youtube-video-imports.md) — Import YouTube videos through the import pipeline
