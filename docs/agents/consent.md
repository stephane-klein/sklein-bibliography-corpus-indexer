# Consent collection

The consent declarations are stored in PostgreSQL. A YAML file remains the
GitOps input: the first boot synchronizes it into the database, and
`pnpm consent:sync` applies later changes without restarting the application.
This document covers the file format, the policy, the database objects and the
interfaces.

## The file and the runtime

Set `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_CONSENT_CONFIG` to the path of the YAML
file. The Helm chart mounts it at
`/etc/sklein-bibliography-corpus-indexer/consent.yaml`; the dev stack uses
[`config/consent.example.yaml`](../../config/consent.example.yaml).

- If the variable is unset and the database has no configuration, the consent
  feature is off.
- At boot, if `consent_config_versions` is empty and the file exists, the
  application parses the file, synchronizes it into the database and uses the
  database as the runtime truth.
- If the database already has a configuration, the mounted file is ignored. Use
  `pnpm consent:sync` to apply a change.
- An invalid file stops the process at boot. A change is applied to every
  instance through `pg_notify('consent_config_changed')`; a five-minute TTL is
  a safety net.

Validate a file before a deployment:

```bash
$ pnpm consent:validate config/consent.example.yaml
```

Upload it to a running application:

```bash
$ pnpm consent:sync --file=config/consent.example.yaml --url=https://app.example.com
```

The command reads `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN` unless
`--token` is given. It also reads `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_URL` or
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN` for `--url`. The server validates the
YAML again, merges the runtime dates and stores a new configuration version.

## The YAML

```yaml
revision: "2026-12-11T09:00:00Z" # optional ISO 8601 label
connection_gap_hours: 2 # optional, default 2, 1..72
activity_throttle_minutes: 5 # optional, default 5, 1..60
banner_snooze_minutes: 30 # optional, default 30, 1..1440

consents:
  - id: access_visibility
    version: 2
    kind: single_choice
    required: false
    default: none
    title: { en: ..., fr: ... }
    description: { en: ..., fr: ... }
    document: { url: ..., label: { en: ..., fr: ... } }
    options: [...]
```

A consent has `id`, `version`, `kind` (`boolean` or `single_choice`), `required`,
an optional `refusal_blocks`, an optional `grace`, an optional `default`,
`title`, an optional `description`, an optional `document` and, for a single
choice, `options`.

- `required: true` without a `grace` is blocking immediately.
- `required: true` with a `grace` is `pending` until the threshold, then
  `mandatory`. A `default` is required and applies while pending. The default is
  a valid option for a choice, `accepted` or `refused` for a boolean.
- `required: false` is optional: no grace, no wall, an optional default.
- `refusal_blocks: true` is allowed only for a required boolean. A refusal is
  explicit: it is recorded, the session is destroyed, and the user lands on
  `/consent/refused`. The default does not trigger this rule.
- `grace` is either `{ days: N }` or `{ connections: N }`, never both.
- A consent answer is one question, one answer. Separate permissions are
  separate consents.

### Content and policy

The **content fingerprint** covers the question: `id`, `kind`, `title`,
`description`, `document` and `options`. It is stored with the answer for the
audit. The **policy** (`required`, `refusal_blocks`, `grace`, `default`) is read
from the current configuration and changes the effective state. It is part of
the configuration fingerprint, so a policy change creates a new configuration
version, but it does not invalidate an existing answer.

Only `version` decides whether an answer is current. Bump it to ask again. A new
`id` is a new question; an old answer with another id is ignored. The content
fingerprint and the configuration revision are proof, not validity conditions.

The configuration history is append-only and the latest row is the current
configuration. A sync inserts a row when its fingerprint differs from the latest
one; syncing the same content again changes nothing. Rolling back to an older
file therefore inserts a new current row, even though the same content already
exists further back in the history.

## The states

| State       | Meaning                                        | Value                     |
| :---------- | :--------------------------------------------- | :------------------------ |
| `answered`  | A current answer exists                        | The answer                |
| `refused`   | A blocking boolean was refused                 | `refused`                 |
| `pending`   | Required, grace not reached, no answer         | The default               |
| `mandatory` | Required, no answer, no grace or grace reached | No value; the wall        |
| `optional`  | `required: false`                              | The answer or the default |

The effective value is the user's answer when it exists, otherwise the default
while pending or optional. The consumer must use this effective value, not a
hardcoded boolean.

### The grace start

Each consent gets an `availableAt`: the first time the couple `id + version`
appeared in the configuration history. The sync merges it; a content change
without a version bump keeps the date; a new version or a new id starts at the
sync time. The time grace and the connection counter both start there.

A connection is a visit after `connection_gap_hours` without authenticated
activity. `record_user_activity` reads `user_activity.last_seen_at`, and after
the gap increments the `consent_activity.connection_count` of pending consents
with `grace.connections`. The activity is updated at most every
`activity_throttle_minutes` on the web and MCP paths. The OPDS path records the
activity on each Basic authentication; the gap still decides whether the
counter moves. With `connections: 5`, five visits are allowed; the sixth makes
the consent mandatory.

## The database

| Object                               | Purpose                                                            |
| :----------------------------------- | :----------------------------------------------------------------- |
| `consent_config_versions`            | Append-only configuration history; the latest row is current       |
| `consent_answers`                    | Append-only consent proof; the latest row per statement is current |
| `user_activity`                      | One row per user: `last_seen_at` and `last_browser_at`             |
| `consent_activity`                   | Connection counter per user, consent and current version           |
| `users.consent_welcome_completed_at` | One-time welcome screen completion; `NULL` means it is required    |
| `get_consent_config()`               | The latest configuration                                           |
| `sync_consent_config(...)`           | Writes a configuration, notifies and cleans counters               |
| `get_user_consent_details(...)`      | Internal full state for one user                                   |
| `get_consent_page_data(...)`         | `/consent` page document                                           |
| `get_user_consents_page_data(...)`   | `/my/consents` page document                                       |
| `get_user_effective_consent(...)`    | One consent for a consuming page or job                            |
| `get_consent_gate_state(...)`        | Hook, banner and OPDS summary                                      |
| `record_user_activity(...)`          | Last activity, connection counters and consent-gated presence      |

The schema is in `sqls/migrations/00040_consent.sql`. The one-time welcome
column is in `sqls/migrations/00041_consent_welcome.sql`. The functions live in
`sqls/functions.sql` and are reloaded by every `pnpm migrate`. The
`access_visibility` consent drives the activity audit: its tables, functions,
pages and deletion rules are in [`activity.md`](./activity.md).

## The gate and the banner

`consentWelcomeHandle` runs before `consentHandle` and is a separate, one-time
gate. It redirects every page route to `/consent/welcome` while
`users.consent_welcome_completed_at` is `NULL`. The page routes are `(public)`,
`(private)` and `(consent)`; the welcome page and `/logout` are exempt. API and
infra routes are skipped. The column defaults to the migration time for existing
rows; signup and invitation acceptance insert `NULL` explicitly, and the welcome
page sets the date on success. A page load with no consent configured sets the
date before redirecting to `/`, so the gate cannot loop.

`consentHandle` in `src/hooks.server.js` runs after authentication for the
private routes, the MCP read-only API and the authenticated API.

1. It ignores requests without a user, `/logout`, the infra routes, the consent
   pages and the API documentation.
2. It calls `get_consent_gate_state` once and stores the summary in
   `event.locals.consentGate`.
3. If `blocking` is true, an HTML request is redirected to `/consent?returnTo=...`
   and a program request receives a `403 application/problem+json`.
4. Pending consents do not block. The private layout renders a banner from the
   summary: the count, the first pending deadline or remaining connections, and
   the links.

OPDS authenticates with HTTP Basic inside `requireOpdsUser`, after the hook. The
gate cannot see a Basic user, so `requireOpdsUser` records the activity and
checks the gate itself. An OPDS client cannot open the consent form, so a
blocking consent returns a short `403` text response.

`authHandle` records the activity before the gate. The gate summary is not the
full detail: the page functions return the detail they need, so a page keeps one
SQL function call.

The banner's snooze link sets the `consent_banner_snoozed` cookie for
`banner_snooze_minutes`. The banner returns on the first navigation after the
cookie expires. A mandatory consent replaces the banner with the wall.

## The pages

| URL                | Purpose                                                                 |
| :----------------- | :---------------------------------------------------------------------- |
| `/consent`         | All consents; pending ones may be skipped; mandatory ones are required  |
| `/consent/welcome` | First visit of a new account; required consents must be answered        |
| `/consent/refused` | Explains the blocking refusal and offers a new sign-in                  |
| `/my/consents`     | Expandable cards, per-consent validation, default, deadline and history |

The consent pages live in `src/routes/(consent)/`, with the shared site header
from the root layout. The gate exempts the `(consent)` routes, so the user can
always answer.

`/consent` uses a form token made of the consent versions only (the chosen
freshness rule). A policy change does not stale the form; a version change does.
The action calls `get_consent_page_data`, then `planConsentSubmission`: a
missing pending answer is ignored, a missing mandatory answer is an error, a
blocking refusal logs out.

After a signup or an invitation acceptance, the user lands on
`/consent/welcome`. The page shows every consent and calls
`planConsentSubmission` with `requireAllRequired: true`: a required consent that
is still `pending` because of its grace must be answered. An optional consent
may stay unanswered. The page redirects to `/` on success, and to `/`
immediately when the configuration has no consent. The page lives in
`(consent)`, so the recurring gate exempts it; the welcome gate keeps the
account there until the page is completed.

`/my/consents` uses one expandable card per consent. A pending card is open when
the page renders; the other cards are closed. Each card posts its own
`?/validate` action with a `consent_id`, so a validation changes one consent
only.

## Consuming a consent

The application uses `access_visibility` in the activity audit described in
[`activity.md`](./activity.md). A page function or a job calls
`get_user_effective_consent(_user_id, _consent_id, _locale)` inside its own
stored function:

```sql
SELECT get_user_effective_consent(
    _user_id => $1::text,
    _consent_id => 'access_visibility',
    _locale => $2::text
);
```

The document contains `state`, `value` (the answer or the default), `source`
(`answer`, `default` or `none`), `default`, the grace details, the recorded
answer, and the labels. A page that needs several consents can call it for each,
or read the full details through an internal page function. The consent id is a
code contract: renaming it in the YAML requires a code change.

The example `access_visibility` has three values: `precise`, `daily` and
`none`. `record_user_activity` reads it at write time to decide what presence
to store; `get_admin_user_activity_page_data` and `get_my_activity_page_data`
read it to decide what to return.

The optional `usage_visibility` consent (default `none`, values `detailed` and
`none`) drives the per-user usage counters used for the anonymous deciles on
`/stats`. `record_manual_search`, `record_document_access` and
`record_document_reading` store a user identifier only when its effective value
is `detailed`. The trigger `consent_answers_prune_usage` deletes the per-user
tables and anonymizes search events when the answer is not `detailed`. See
[`stats.md`](./stats.md).

## Custom HTML artifacts

The current scope is the typed `/consent` page. If a project later needs a
custom HTML artifact, the chosen direction is:

- store the HTML fragment in `consent_config_versions.document`, with a field
  schema beside it; the database is the right place for a few kilobytes;
- allow JavaScript inline only for operator-authored, reviewed artifacts, as an
  explicit trust decision; an iframe is not imposed;
- the server validates only the fields declared in the schema;
- the content fingerprint and the version cover the artifact.

## Tests

- `test/consent/config.test.js` — parsing, policies, system settings,
  fingerprints.
- `test/consent/plan.test.js` — submission plan, availability merge, returnTo.
- `test/consent/welcome.test.js` — the one-time welcome gate.
- `test/consent/db.js` — configuration sync, state functions, activity and
  counters against a real database (`pnpm test:db`).
- `test/activity/db.js` — activity capture per consent level, pruning, admin
  views and page documents (`pnpm test:db`).

## Limits

- No questionnaire, no free text, no multiple choice, no conditional question.
- The activity audit has no page-level detail and no automatic purge; see
  [`activity.md`](./activity.md).
- No custom HTML artifact yet.
- The YAML file is the GitOps input; the database is the runtime truth after the
  first sync.
- The OPDS feed and downloads are gated; the HTML `/opds` page stays readable
  by anonymous visitors.
