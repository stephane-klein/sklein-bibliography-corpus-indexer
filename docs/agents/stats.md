# Anonymous traffic statistics

The `/stats` page shows an anonymous overview of site traffic to signed-in
users: registered accounts, accounts active today, yesterday and over 30 days,
and daily, weekly and monthly charts of active and new accounts and invitations
sent.

## Tables and functions

- `site_daily_stats` holds one anonymous row per Europe/Paris day:
  `day`, `active_users`, `active_users_7d` and `active_users_30d`.
  The migration is `sqls/migrations/00047_site_daily_stats.sql`.
- `upsert_site_daily_stats(_day date)` counts active accounts from
  `user_activity.last_seen_at` for that day and the 7 and 30 days ending on that
  day. It upserts the row and is safe to replay.
- `get_stats_page_data()` returns the page document. Today's active count and
  the current week and month counts are read live from `user_activity`.
  Earlier active counts come from `site_daily_stats` and are null when no daily
  snapshot exists yet.
- `newUsers` counts active accounts created on the day. `invitationsSent`
  counts rows in `invitations` created on the day.

No user identifier is stored in `site_daily_stats`.

## Daily job

The `stats.daily` handler in `src/lib/server/jobs/handlers.js` writes yesterday's
row. The schedule in `src/lib/server/jobs/schedules.js` runs at `15 0 * * *` in
`Europe/Paris`. The Helm chart runs the worker in-process by default. In
development, start the `worker` daemon with `pitchfork start worker`.

## Page

- `src/routes/(private)/stats/+page.server.js` requires a signed-in user and
  calls `get_stats_page_data()`.
- `src/routes/(private)/stats/+page.svelte` renders the totals and the three
  LayerChart charts from `_components/StatsChart.svelte`.
- The footer links to `/stats` for signed-in users.
- The chart scale helper lives in `src/routes/(private)/_components/chart-scale.js`
  and is shared with the admin activity charts.

## Seed

`sqls/seeds/00003_site_daily_stats.sql` writes 180 days of fake totals ending
yesterday when the table is empty. The seed is for development only.

## Tests

`test/stats/db.js` covers the daily upsert and the page document. It runs with
`pnpm test:db` against a real database, in a transaction that is rolled back.
