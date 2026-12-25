# Anonymous statistics

The `/stats` page shows an anonymous overview of site activity and corpus use
to signed-in users: registered accounts, active accounts, invitations sent,
manual searches, MCP calls, document accesses and reading time.

The period selector at the top offers 7, 30 or 90 days (`?days=`), 30 by
default. Every counter, daily chart and decile block follows the selected
period; the old fixed 12-week and 6-month traffic charts are removed.

Everything displayed is an aggregate. No user identifier, no IP address, no
search text, no document title and no MCP query is returned by the page.

## Tables and functions

- `site_daily_stats` holds one anonymous row per Europe/Paris day:
  `day`, `active_users`, `active_users_7d` and `active_users_30d`.
  The migration is `sqls/migrations/00047_site_daily_stats.sql`.
- `documents_search_events` holds one row per manual search submitted on
  `/documents`: `mode` (`keywords`, `semantic` or `filters`), filter booleans,
  `content_scope`, `result_count`, `duration_ms` and an optional `user_id`.
  `user_id` is filled only when `usage_visibility` is `detailed`; it is
  `ON DELETE SET NULL`, so deleting an account keeps the anonymous counter.
  The search form sends a hidden `search=1` marker, so pagination and
  automatic page-size changes do not count as new searches. The migrations are
  `sqls/migrations/00048_search_and_document_stats.sql` and
  `00049_usage_user_stats.sql`.
- `document_access_daily_stats` holds one anonymous row per `node_slug`,
  Europe/Paris day and channel (`page`, `markdown`, `source_file`, `opds`).
  The table has no foreign key because `hierarchical_content_nodes` is
  unlogged; it stores the stable node slug.
- `document_reading_daily_stats` holds one anonymous row per `node_slug` and day
  with `read_seconds` and `reading_sessions`. The timer starts when a
  non-container document page opens. It adds time only while the tab is
  visible and stops after 5 minutes without mouse movement, click, keyboard
  input, touch or scroll; the next action resumes it. The client sends the
  duration to `POST /documents/[nanoid]/reading/` when the tab is hidden or
  the page is left, with `sendBeacon` or a keepalive `fetch`.
- `user_document_access_daily_stats` holds per-user daily access counters per
  channel. `user_document_reading_daily_stats` holds per-user daily read
  seconds and session counts. Both are written only when `usage_visibility` is
  `detailed`, store no node slug or title, and cascade with the account.
- `upsert_site_daily_stats(_day date)` counts active accounts from
  `user_activity.last_seen_at` for that day and the 7 and 30 days ending on that
  day. It upserts the row and is safe to replay.
- `record_manual_search(...)` inserts one search counter row and stores
  `user_id` only when `usage_visibility` is `detailed`.
- `record_document_access(_node_slug text, _channel text, _user_id text)`
  increments the anonymous daily counter and the per-user counter when
  `usage_visibility` is `detailed`.
- `record_document_reading(_node_slug text, _seconds integer, _user_id text)`
  adds a reading report between 1 and 7200 seconds to the anonymous and
  consent-gated per-user counters and returns whether it was recorded.
- `get_stats_page_data(_days integer)` accepts 7, 30 or 90 (other values fall
  back to 30) and returns the page document: totals, daily series, search, MCP
  and document counters, and deciles. It returns only aggregated decile groups,
  never a user identifier.
- The trigger `consent_answers_prune_usage` deletes the two per-user tables and
  anonymizes `documents_search_events` when a `usage_visibility` answer is not
  `detailed`.

## Consent and deciles

The `usage_visibility` consent is optional, defaults to `none`, and has the
values `detailed` and `none`. It is declared in `config/consent.example.yaml`.
`detailed` lets the site store per-user counters; `none` prunes them.

Deciles are computed over the active accounts of each metric for the selected
period. Decile `D1` is the top 10% most active and `D10` the bottom 10%. Each
block shows the account count, total actions, share of the total and the
headline for the top 10%. A group is never shown with fewer than 5 accounts:
fewer than 50 active accounts displays an "insufficient" message instead.
Metrics are manual searches, MCP calls, document accesses and reading time.

## Daily job

The `stats.daily` handler in `src/lib/server/jobs/handlers.js` writes yesterday's
row. The schedule in `src/lib/server/jobs/schedules.js` runs at `15 0 * * *` in
`Europe/Paris`. The Helm chart runs the worker in-process by default. In
development, start the `worker` daemon with `pitchfork start worker`.

## Page

- `src/routes/(private)/stats/+page.server.js` requires a signed-in user, reads
  `?days=7|30|90` (default 30) and calls `get_stats_page_data(_days => ...)`.
- `src/routes/(private)/stats/+page.svelte` renders the period selector, a
  colour-coded table of contents, then four numbered sections: service use
  frequency, manual searches, MCP server usage and document access. Each section
  uses `_components/StatsSection.svelte` for its tinted header band and number
  badge. The traffic daily chart uses `_components/StatsChart.svelte`; the usage
  charts use `_components/UsageDailyChart.svelte`; the decile blocks use
  `_components/StatsDeciles.svelte`.
- The optional `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_PUBLIC_LAUNCH_DATE`
  environment variable (`YYYY-MM-DD`) sets the public launch milestone. The
  section shows the date and the daily chart draws a dashed vertical rule when
  the date falls inside the selected period. An absent or invalid value shows
  no milestone and logs a warning. The parser is
  `src/lib/server/site-launch-date.js`.
- The footer links to `/stats` for signed-in users.
- The chart scale helper lives in `src/routes/(private)/_components/chart-scale.js`
  and is shared with the admin activity charts.

## Instrumentation

- Manual search: `src/routes/(private)/documents/+page.server.js` calls
  `recordManualSearch` from `src/lib/server/document-stats.js` after a form
  submit whose results page is 1.
- Document access: `src/lib/server/document-stats.js` calls
  `record_document_access` from the document page, the Markdown export, the
  source file download and the OPDS download. The page channel is recorded by
  `POST /documents/[nanoid]/access/`, called by the page when it is shown, so
  SvelteKit hover prefetch does not count an access. A storage error is not
  counted. MCP `readDocument` is not counted in the document channels; it stays
  visible as an MCP tool call only.
- Reading time: `src/routes/(private)/documents/[nanoid]/_components/reading-timer.js`
  starts from an `$effect` in the document page for non-container nodes.

## Seed

`sqls/seeds/00003_site_daily_stats.sql` writes 180 days of fake totals ending
yesterday when the table is empty. `sqls/seeds/00004_usage_stats.sql` creates 60
fake `usage-seed-XX` accounts, then writes 90 days of fake search events, MCP
calls, document accesses, reading time and per-user counters. Per-user deciles
therefore have enough active accounts in development. The MCP block runs only
when `mcp_access_log` is empty. The seeds are for development only.

## Tests

`test/stats/db.js` covers the daily upsert, the page document for 7/30/90 days,
the document access and reading functions, the decile aggregates and the usage
sections. It runs with `pnpm test:db` against a real database, in a transaction
that is rolled back.
