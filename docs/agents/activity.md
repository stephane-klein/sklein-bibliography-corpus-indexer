# Activity audit

The activity audit shows site usage, visit duration and presence time ranges to administrators, and shows the same data to each user. It is driven by the `access_visibility` consent and stores no page-level detail.

## Consent contract

`access_visibility` is a single-choice, optional consent (`required: false`, default `none`) with three values:

| Value     | Stored presence                                                                                         |
| :-------- | :------------------------------------------------------------------------------------------------------ |
| `precise` | visits in `activity_visits`, 15-minute buckets in `activity_presence`, daily summary in `activity_days` |
| `daily`   | daily summary in `activity_days` only                                                                   |
| `none`    | nothing in the activity tables                                                                          |

The effective value decides what is written, not only what is displayed. `record_user_activity` reads it through `get_user_effective_consent(_user_id, 'access_visibility', 'en')` at write time. The consent id is a code contract: renaming it in the YAML requires changing the SQL function and the trigger.

The consent is optional so that refusing or ignoring it does not block the site. The example configuration sets version 2 with options `precise`, `daily` and `none`; older `access_visibility` answers are not current.

## What is written

- A **visit** is a run of browser activity without a gap longer than 30 minutes. The 30-minute gap is the `_visit_gap` argument of `record_user_activity`; it is separate from `connection_gap_hours` used by the consent connection grace.
- Only browser sessions write presence. An authenticated request carrying an API token or an OAuth access token, and an OPDS request, updates `user_activity.last_seen_at` and the consent connection counters, but it passes `_browser_session => false` and writes no activity row.
- `user_activity.last_browser_at` is the browser activity throttle. It keeps API token traffic from hiding browser presence; `last_seen_at` continues to feed the consent connection counters. `validateSession` returns `last_browser_at`, while the API token and OAuth token validators keep `last_seen_at`.
- A visit stores `started_at` and `last_seen_at`; duration is `last_seen_at - started_at`. The activity throttle is 5 minutes by default, so duration and visit boundaries are estimates to the throttle. `activity_presence.bucket_start` is aligned to 15 minutes and has a check constraint.
- `activity_days` is written for both `precise` and `daily` levels. `day` is a Europe/Paris calendar day. `visit_count` counts visits started on that day; an active day that only continues a visit from the previous day gets 1. No duration is stored at the daily level.
- `activity_admin_views` records administrator consultations of `/admin/users/[id]/activity`, grouped by administrator, target and Europe/Paris day. A self-view is not logged. The target sees these rows on `/my/activity`.

## Retention and deletion

There is no automatic purge for now: rows remain until the account is deleted or the consent is lowered.

- Deleting a user cascades to `activity_visits`, `activity_days` and `activity_admin_views`; `activity_presence` cascades from its visit.
- The trigger `consent_answers_prune_activity` on `consent_answers` deletes detailed rows when a new `access_visibility` answer no longer allows them. A downgrade to `daily` deletes visits (and their presence buckets) and keeps days. A withdrawal to `none` deletes visits and days.
- The trigger is declared in `sqls/migrations/00045_activity_audit.sql`; the function is in `sqls/functions.sql`.

The consent text and `/my/activity` say that data is kept until account deletion. Before a production use, decide a retention duration with the data protection officer and add a purge. There is no purge function or scheduled job today.

## Tables and functions

The schema lives in `sqls/migrations/00045_activity_audit.sql` and `sqls/schema.sql`:

- `activity_visits(id, user_id, started_at, last_seen_at)`
- `activity_presence(visit_id, bucket_start)`
- `activity_days(user_id, day, visit_count)`
- `activity_admin_views(admin_user_id, target_user_id, viewed_on, view_count)`

The functions in `sqls/functions.sql`:

| Function                                                | Role                                                                                        |
| :------------------------------------------------------ | :------------------------------------------------------------------------------------------ |
| `record_user_activity(...)`                             | Last activity, consent connection counters and consent-gated presence                       |
| `get_user_presence_days(...)`                           | Internal helper: merged 15-minute ranges per day, in Europe/Paris                           |
| `get_user_habitual_slots(...)`                          | Internal helper: two most frequent two-hour slots over 30 days                              |
| `get_user_activity_details(...)`                        | Internal helper: consent summary, visits, presence, habitual slots and days                 |
| `get_admin_activity_page_data(...)`                     | `/admin/activity` document; activity overview plus invitation sends and account creations   |
| `get_admin_user_activity_page_data(...)`                | `/admin/users/[id]/activity` document; logs the consultation when admin differs from target |
| `get_my_activity_page_data(...)`                        | `/my/activity` document plus the administrator consultations                                |
| `trigger_consent_answers_after_insert_prune_activity()` | Deletes rows removed by a downgrade or withdrawal                                           |

`get_admin_activity_page_data` counts active accounts (`users.is_active`) and reads each effective consent through a lateral call. The hour heatmap omits cells with fewer than 3 distinct accounts. Visit metrics and the heatmap cover `precise` accounts only; active counts and frequency cover `precise` and `daily` accounts. The overview period is selected with `?days=7|30|90` (default 30).

The same function also returns growth counters for the last calendar days of the period, ending on the current Europe/Paris day. `invitations.sent` counts rows in `invitation_email_sends` (resends included); `invitations.accepted` counts distinct invitations sent in the period that have `accepted_at` set. `accounts.created` counts users created in the period; `accounts.invited` counts those with an accepted invitation pointing at them. These aggregate counters do not read or depend on `access_visibility` consent.

`get_admin_user_activity_page_data` is VOLATILE because it inserts or increments the row in `activity_admin_views`. Its route passes the last 30 days. It returns up to 50 recent visits in that range, 14 days of presence, the two habitual slots and up to 400 daily rows. A `none` account returns the consent summary with empty arrays. `get_my_activity_page_data` uses the same 30-day range.

## Pages

- `/admin/activity` — overview: active counts, consent coverage, presence heatmap by weekday and hour, daily active users, visit duration distribution, usage frequency, invitation emails sent and account creations. A new link `Activité` lives in the admin sub-navigation.
- `/admin/users/[id]/activity` — per-account page: an identity line (name, account status, role, creation date), a collapsed consent proof panel (level, answer date, what is shared, question version and explicit answer or default), then the presence strip, visits, habitual slots or daily table. Each opening is logged. The users table links to it with `Activité`.
- `/my/activity` — user view: the same sections, what is recorded and not recorded, retention, the link to `/my/consents`, and the list of administrator consultations. The `/my` sub-navigation links to it when at least one consent is configured.
- `/privacy/` — public instance page served from RustFS: short statement that the activity audit records only what the user allowed, plus the administrator commitment about server and reverse-proxy logs. The fixture texts live in `fixtures/pages/en/privacy.md` and `fixtures/pages/fr/privacy.md`. A deployed instance must update its own `privacy` page in the pages bucket.

Times come from SQL as UTC ISO strings and are formatted in Europe/Paris by `src/lib/shared/activity-format.js`. Calendar days in `activity_days` are already Europe/Paris dates and are formatted as plain dates. The shared Svelte components live in `src/routes/(private)/_components/`: `ActivityPresenceStrip.svelte`, `ActivityVisitsTable.svelte`, `ActivityDaysTable.svelte` and `ActivityHabitualSlots.svelte`.

The admin charts use LayerChart and live in `src/routes/(private)/admin/activity/_components/`: `ActivityHourHeatmap.svelte` (`Chart` + `Cell`), `ActivityDailyBars.svelte` (`BarChart`), `ActivityDurationChart.svelte` (`BarChart` horizontal), `ActivityInvitationBars.svelte` (`BarChart`) and `ActivityAccountBars.svelte` (stacked `BarChart` for invited and other accounts). The color variables live in `src/lib/chart-theme.css` on `.lc-root-container`. LayerChart renders on the client; each chart wrapper reserves a fixed height to avoid layout shift. The 14-day presence strip in `ActivityPresenceStrip.svelte` stays a compact CSS timeline: LayerChart axes and tooltips made it too heavy for the side-by-side card.

## Limits

- No page-level detail: no URLs, no time per page, no route labels.
- No IP address, raw User-Agent, device, location, session replay or keystrokes in the audit tables.
- No automatic purge and no configurable retention setting yet.
- Duration and visit boundaries are estimates to the 5-minute activity throttle.
- The timezone is fixed to Europe/Paris for day cuts and display.

## Tests

`test/activity/db.js` covers the three consent levels, API token exclusion, visit splitting after 30 minutes, pruning on downgrade or withdrawal, the overview, the admin view log, the user view and the no-consent case. It runs with `pnpm test:db` against a real database, in a transaction that is rolled back.
