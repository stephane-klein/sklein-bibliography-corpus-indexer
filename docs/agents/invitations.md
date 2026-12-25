# Invitations

## What it does

A user with an invitation quota can create an invitation link and send it to a
person. The person opens the link and creates an account. Public signup can stay
closed.

An optional moderation step makes a new invitation wait for an administrator
before the link becomes usable. An invitation created by an administrator is
approved at creation: its link works immediately and it never enters the queue.

A moderator can change another user's invitation quota on `/admin/users`. A
moderator cannot change their own quota.

## Environment

- `INVITATIONS_ENABLED` — opens `/invitations` and the accept route. Only the
  literal `true` opens them.
- `INVITATIONS_MODERATION_ENABLED` — makes new invitations wait for an
  administrator. Only the literal `true` opens it.
- `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_EMAIL` — receives the email sent
  when an invitation enters the moderation queue. It also names the active
  administrator account that owns content nodes imported with the shared admin
  token.

## Tables

- `users.invitation_quota`: `-1` unlimited, `0` forbidden, `N > 0` N active
  invitations.
- `users.is_admin`: grants access to `/admin/invitations` and `/admin/users`,
  including invitation quota changes; the own invitations of an administrator
  are approved at creation.
- `invitations`: one row per link. It stores the invited person, the granted
  quota, the moderation fields and the accepted account. The admin user sync
  records an already-accepted invitation, with `firstname` and `lastname` NULL
  and `approved_at` NULL, when a payload declares `invited_by_email`.
- `invitation_email_sends`: one row per invitation email, inserted by the
  `email.invitation` job handler after the SMTP server accepts the message.

An invitation holds its quota slot while it is `awaiting_moderation`, `pending`
or `accepted`. An `expired`, `rejected` or `revoked` invitation frees the slot.

`invitation_status()` is the single source of truth for the status order. Every
query calls it. Do not copy the order into JavaScript.

## Routes

- `GET /invitations` (`(private)` group) — the inviter page: quota, create
  form, invitation list, private tree.
- `GET /invitations/accept/<token>` (`(public)` group) — the acceptance page.
  It works while `SIGNUP_ENABLED=false`. After acceptance the account opens a
  session and lands on `/consent/welcome` when the consent feature is
  configured.
- `GET /admin/invitations` (`(private)` group) — the moderation queue, which
  lists only the invitations that wait for a decision. The page returns 403
  when `users.is_admin` is false.
- `GET /admin/users` (`(private)` group) — search a user and change their
  invitation quota. The page returns 403 for a non-admin. The action refuses a
  change of the admin's own quota.
- `GET /api/v1/admin/invitations`, `POST .../<id>/approve`,
  `POST .../<id>/reject` — the same queue through the admin token.

## Stored functions

`sqls/functions.sql` holds:

- `invitation_status(...)` — the status contract.
- `get_invitations_page_data(_user_id)` — one JSONB document for the inviter
  page. Its recursive tree carries `CYCLE` so a malformed cycle cannot loop.
  The page uses the display name or email when an invitation has no name pair.
- `create_invitation(...)` — checks the quota under a row lock, then inserts.
  With moderation it waits for an administrator, unless the inviter is an
  administrator.
- `get_invitation_accept_page_data(_token)` — the public fields of one link.
- `accept_invitation(...)` — creates the account and marks the link accepted.
- `get_admin_invitations_page_data(_limit, _offset)` — the moderation queue.
- `get_admin_users_page_data(_search, _limit, _offset)` — the admin users page:
  quotas and active invitation counts.
- `approve_invitation(...)` and `reject_invitation(...)` — one decision each.

The email queueing stays in `src/lib/server/invitation-moderation.js`, after the
database transaction. The worker sends the message and records the send. A
failed enqueue never removes an invitation or rolls back the approval.

## Code map

- `src/lib/server/invitations.js` — flags, quota parsing, the granted quota
  rules and the self-change rule.
- `src/lib/server/invitation-moderation.js` — approval, rejection and the admin
  notice.
- `src/lib/server/email/invitation.js` — renders and queues the three invitation
  emails.
- `src/routes/(private)/invitations/` — the inviter page and its components.
- `src/routes/(public)/invitations/accept/[token]/` — the acceptance page.
- `src/routes/(private)/admin/invitations/` — the moderation page.
- `src/routes/(private)/admin/users/` — the quota page and its editor.

## Tests

- `pnpm test` runs `test/invitations.test.js`, the pure rules.
- `pnpm test:db` runs `test/invitations/db.js` and `test/consent/db.js`, the
  database behaviour.

The database tests open a transaction and roll it back. They run against the
local test database described in [`database.md`](./database.md#database-tests).
They skip when `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL` is unset.
