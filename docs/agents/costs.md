# Instance Costs

## Purpose

The paid-call ledger in `cost_entries` is exposed to administrators on
`/admin/costs/`. The page shows the instance total, breakdowns by day, model,
import and user, and a paginated list of every ledger line. Amounts are in US
dollars.

The first worker start after a fresh migration enqueues a `pricing.refresh` job
when `model_prices` has no fetched token price or no fetched audio price
(`source <> 'manual'`). This fills the provider prices before the daily `03:30`
schedule runs. The manual Voyage
rows do not block this initial refresh. Prices are frozen on each `cost_entries`
row when a call is recorded, so a price refresh does not change past entries
whose amount is `NULL`.

## Audio prices

A transcription model is billed by the duration of the audio.
`model_prices.price_per_audio_minute_usd` stores the price of one minute. The
refresh reads it from LiteLLM (`input_cost_per_second`), only for the models with
`mode = audio_transcription`. models.dev has no such price, so the merge keeps the
LiteLLM value when both sources know the model.

Pass `audioSeconds` to `recordCostEntry()`. The entry stores the duration in
`audio_seconds` and the frozen price. Do not also pass tokens for a provider that
bills only the duration. The amount is `NULL` when the audio price is missing.

## SQL function

`get_costs_page_data(_limit, _offset)` in `sqls/functions.sql` returns one JSONB
document per page render. The page calls it with named arguments through
`sql.unsafe()`. The function is reloaded by `pnpm migrate`; no migration is
needed.

- `totals`: known amount sum, entry count and unknown amount count.
- `daily`: one row per `Europe/Paris` calendar day, ordered by day.
- `models`: totals and token sums by provider, model and billing basis, ordered
  by amount.
- `imports`: totals by import id with title and root slug; calls without an
  import form the `import_id = null` group.
- `users`: totals by user id with email and display name; calls without an
  account form the `user_id = null` group.
- `lines`: one page of detailed calls ordered newest first, with user, import,
  stage, origin, operation, model, billing basis, tokens and amount.
- `lines_total`: total number of detailed lines before pagination.

Known amounts are summed. A line whose `amount_usd` is `NULL` because its price
was missing stays in the entry and call counts, appears in `unknown_entries`,
and shows as unknown in the page. `input_tokens` excludes the tokens read from
the provider cache; those tokens are stored in `cached_input_tokens` and priced
with the cached input price. `_limit` is clamped to 1..100 and `_offset` to 0 or
more.

## Page

- `src/routes/(private)/admin/costs/+page.server.js` checks
  `locals.user.is_admin === true` and returns `403` for other visitors. It
  reads `page` from the query string, uses 50 lines per page and returns the
  SQL document with pagination values.
- `src/routes/(private)/admin/costs/+page.svelte` shows three summary cards,
  the unknown-amount warning when needed, tables for the four breakdowns and
  the detailed table with first/previous/next/last links.
- `src/routes/(private)/_components/AdminSectionNav.svelte` adds the `Costs`
  link to the admin navigation.
- The messages live in `messages/en.json` and `messages/fr.json` under
  `admin_costs_*` and `nav_costs`.

## Tests

`test/costs/db.js` inserts fixture entries in a rolled-back transaction and
checks the totals, daily `Europe/Paris` grouping, model, import and user groups,
unknown amounts, line fields and pagination. `test/costs/admin-costs-page.test.js`
checks that the page load refuses anonymous and non-administrator sessions.
