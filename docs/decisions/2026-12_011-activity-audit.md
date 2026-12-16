---
status: accepted
date: 2026-12-16
decision-makers: Stéphane Klein
ai-assistants: DeepSeek V4.1 Flash (OpenCode Go)
---

# ADR 011 — Consent-gated activity audit

## Context and Problem Statement

The application had a consent declaration named `access_visibility` and a single `user_activity.last_seen_at` row per account. It had no admin audit page, no session capture and no presence history. The `sessions` table holds authentication sessions with a 30-day rolling expiry; a session duration is not a presence duration. The feature was backported from `sveltekit-ssr-skeleton` commit `3bbfeffb3f4f2013cafacd1343fc7759a5bd10ac` and adapted to this project.

The administrator needs to see site usage, visit duration and presence time ranges. Users must be able to choose whether their activity is recorded and shown. The previous consent options (`precise`, `day`, `week`, `month`, `none`) described only the precision of the last activity; they could not support durations or presence slots.

## Decision Drivers

- The consent value must decide what is stored, not only what is displayed.
- The feature must not become page-level surveillance or a productivity ranking.
- Duration is an estimate from the existing activity throttle.
- The admin page must stay expensive to misuse and easy to audit.
- The application reuses the consent system, the hook and the stored-function-per-page rule.

## Considered Options

- **A. Consent-gated presence capture with three levels** — `precise` visits and 15-minute slots, `daily` days and visit count, `none` nothing.
- **B. Derive activity from the existing `last_seen_at` only** — no new capture, but no history, no duration and no presence range.
- **C. Store a raw request event log with page URLs** — richer analysis, but much more personal data and a separate page-level consent.
- **D. Record activity for every account and filter it at display time** — simpler writes, but it breaks the promise that `none` records nothing.

## Decision Outcome

Chosen option: **A. Consent-gated presence capture with three levels**, because it answers the duration and presence questions while keeping the write path under the user choice.

### `access_visibility` becomes an optional consent with three values

The example configuration moves `access_visibility` to version 2, `required: false`, default `none`, with `precise`, `daily` and `none`.

The effective value is read in `record_user_activity` at write time:

- `precise` writes a visit, a 15-minute bucket and the daily row;
- `daily` writes the daily row only;
- `none` writes nothing in the activity tables.

The consent is optional because tying access to the site to activity analytics weakens free consent. The required charter remains a separate consent.

### A visit is not an authentication session

A visit is a run of browser activity without a gap longer than 30 minutes. The duration is the last activity sample minus the first one. The 5-minute activity throttle makes this an estimate. API token requests, OAuth access token requests and OPDS requests update the connection counters but never write presence. The technical `user_activity.last_browser_at` keeps API traffic from hiding browser presence, while `last_seen_at` still feeds the consent connection grace.

### No page detail, no device, no IP

The audit stores visits, buckets, days and admin consultations. It stores no URL, no route id, no time per page, no IP address, no raw User-Agent, no location, no replay and no keystroke. This is the main limitation and the main minimization choice. Page-level analytics would need a separate consent and a separate design.

### The administrator access is visible to the user

Opening `/admin/users/[id]/activity` records the administrator, the target and the day in `activity_admin_views`, except for a self-view. The target sees the consolidated consultations on `/my/activity`. The overview is aggregate and omits heatmap cells with fewer than 3 accounts.

### Retention is temporary: until account deletion, with no automatic purge

For now, rows stay until the account is deleted, the consent is lowered or the consent is withdrawn. The trigger `consent_answers_prune_activity` deletes visits and presence on a downgrade to `daily`, and visits, presence and days on a withdrawal to `none`. Deleting the user cascades to every activity table. The consent text and `/my/activity` state that data is kept until account deletion.

This choice does not satisfy the storage limitation principle for a production service. A duration must be chosen with the data protection officer before production, and a purge can be added without changing the model.

### The privacy statement stays on the instance page

The privacy statement about the activity audit and the administrator commitment about server and reverse-proxy logs belongs to the existing instance `privacy` page served from RustFS by `(public)/[slug]`. The repository updates `fixtures/pages/en/privacy.md` and `fixtures/pages/fr/privacy.md`, and a deployed instance updates its own page. A static route would shadow the instance page already linked from `/mcp/log` and the footer.

### Strengths and weaknesses of the chosen option

**Consent at write time**

- Good, because choosing `none` leaves no activity history to leak or misuse.
- Good, because the admin page and the user page read the same effective value.
- Bad, because a downgrade or withdrawal deletes history that cannot be recovered.

**Duration and presence without page detail**

- Good, because visits, buckets and days answer the usage question.
- Good, because the design avoids the most sensitive data (URLs, ids, IP).
- Bad, because the administrator cannot see which page was used.

**Accountable administration**

- Good, because the target sees who consulted their activity.
- Bad, because the view log adds one write on every detail page load.

**No automatic purge for now**

- Good, because no history is lost during development and early use.
- Bad, because the data grows and a production retention duration is still required.

## Pros and Cons of the Other Options

### B. Derive activity from the existing `last_seen_at` only

**Strengths**

- No new table and no new write path.
- No additional personal data.

**Weaknesses**

- One timestamp per account cannot give a duration or a presence range.
- No history means no daily active counts or trend.

### C. Store a raw request event log with page URLs

**Strengths**

- Detailed page usage and per-page time.
- Flexible analysis.

**Weaknesses**

- URLs contain identifiers and query parameters.
- Requires a second consent and a stronger retention and access policy.
- The risk of misuse as individual surveillance is much higher.

### D. Record activity for every account and filter it at display time

**Strengths**

- Simple write path.
- The admin can change the display policy later without losing data.

**Weaknesses**

- A `none` account still has recorded history.
- The consent text would promise something the database does not enforce.
- The data becomes a liability in case of a breach.

## More Information

- [`docs/agents/activity.md`](../agents/activity.md)
- [`docs/agents/consent.md`](../agents/consent.md)
- [`sqls/migrations/00045_activity_audit.sql`](../../sqls/migrations/00045_activity_audit.sql)
- [`config/consent.example.yaml`](../../config/consent.example.yaml)
- Backport source: `sveltekit-ssr-skeleton` commit `3bbfeffb3f4f2013cafacd1343fc7759a5bd10ac`
