# Sklein Bibliography Corpus Indexer

`sklein-bibliography-corpus-indexer` builds and serves an index of a bibliography corpus, with full-text and semantic search over it.

It has two parts: a web application, which lets me explore the corpus, and a CLI, which splits the Markdown files into _chunks_, triggers the embedding computation, then imports the result into the database.

The corpus data lives in a PostgreSQL database. The web application exposes an [MCP](https://modelcontextprotocol.io/) server that lets an AI agent query this document base with [BM25](https://en.wikipedia.org/wiki/Okapi_BM25) and vector searches fused by [Reciprocal Rank Fusion](https://www.paradedb.com/learn/search-concepts/reciprocal-rank-fusion) (RRF). That server provides the retrieval component of a [RAG](https://en.wikipedia.org/wiki/Retrieval-augmented_generation), the generation being handled by the client AI agent ([OpenCode](https://opencode.ai/) or [Claude](https://claude/), for example) connected to this MCP server.

The CLI ships separately as `@stephane-klein/sklein-bibliography-corpus-indexer-cli`, and its source code lives in [`packages/cli`](./packages/cli). The [`./contents/`](./contents/) directory holds a sample corpus in the expected format: books and standalone documents.

> [!WARNING]
> **Status**: the project is under active development, and I use it primarily for myself. The application still has bugs and rough edges in its interface, and it changes fast.

## Tech Stack

This project was built on the [SvelteKit SSR skeleton](https://github.com/stephane-klein/sveltekit-ssr-skeleton/tree/main).

- Runtime: Node.js 26 (ESM)
- Package manager: pnpm
- Framework: SvelteKit 3 (SSR)
- Bundler: Vite
- Adapter: @sveltejs/adapter-node
- Database: PostgreSQL 18 with [ParadeDB pg_search (BM25)](https://github.com/paradedb/paradedb), [pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html) and [pgvector](https://github.com/pgvector/pgvector)
- SQL client: [postgres](https://github.com/porsager/postgres)
- Object storage: [RustFS](https://rustfs.com/) (S3-compatible), with the AWS SDK for JavaScript v3
- Migrations: [postgres-shift](https://github.com/porsager/postgres-shift)
- Mail: [nodemailer](https://nodemailer.com/) over SMTP
- CSS: [UnoCSS](https://unocss.dev/)
- i18n: [Paraglide JS](https://paraglidejs.com/)
- Lint / Format: ESLint + Prettier (eslint-plugin-svelte, prettier-plugin-svelte)
- Tooling: [Mise](https://mise.jdx.dev/), [Pitchfork](https://pitchfork.jdx.dev/)
- DevTools: [Svelte DevTools for Vite](https://sveltejs.github.io/vite-devtools-svelte/) in the [Vite DevTools](https://devtools.vite.dev/) dock (dev server only)
- Dev mail: [Mailpit](https://github.com/axllent/mailpit) (SMTP + web UI)
- Containers: Podman Compose
- Secret detection: [betterleaks](https://github.com/betterleaks/betterleaks)

## Getting Started

The dev-stack services run under [Pitchfork](https://pitchfork.jdx.dev/): one
command starts PostgreSQL, Mailpit, RustFS, the migrations, the seed and the dev
server, in dependency order and in the background. Safe to rerun.

```bash
$ mise install                # install Node.js, pnpm and Pitchfork via mise
$ pnpm install
$ pitchfork start webapp      # start postgres, mailpit and rustfs,
                              # create the bucket, run migrate and seed,
                              # then the dev server
$ pitchfork logs webapp --tail
```

Open http://localhost:5173 in your browser.

The dev server also exposes the Svelte DevTools. Open the floating Vite
DevTools handle in the page, then **Svelte tools**. The first visit asks for a
one-time code printed by `pitchfork logs webapp`.

Default user (see [`./sqls/seeds/00002_users.sql`](./sqls/seeds/00002_users.sql)):

- email: `alice@example.com`
- password: `password123`

Five extra demo accounts exist for testing collection sharing:
`bob@example.com`, `carol@example.com`, `dave@example.com`,
`erin@example.com` and `frank@example.com`, all with the password `password123`.

To send a test email, run `mise run send-test-mail`. Mailpit captures all the
emails it sends: run `pitchfork proxy status` to get its URL.

### Local Rustrak error tracking

Rustrak is optional in local development and is not a dependency of `webapp`.
Start it when you need to capture local errors:

```bash
$ pitchfork start rustrak
$ mise run rustrak-info
```

The daemon runs the `rustrak` service from `compose.yaml` and exposes it through
the Pitchfork proxy. When it is ready, it writes `.pitchfork-rustrak.env` and
restarts the running `webapp`, `worker` and `preview` daemons. Those daemons
read the file through `env_file` in `pitchfork.toml`, so the local application
connects to Rustrak automatically.

The dashboard login is `alice@example.com` with the password `password123`. The
MCP endpoint is `<dashboard-url>/mcp`; `mise run rustrak-info` prints the URL and
the token stored in `config/rustrak/mcp-token`.

When Rustrak is not started, `.pitchfork-rustrak.env` is absent. Sentry is not
initialized, the tunnel route returns `404` and the application sends nothing.
Stopping Rustrak removes the file and restarts the running application daemons
without the DSN.

The local database lives in the `${COMPOSE_PROJECT_NAME}_rustrak` volume.
`pitchfork stop rustrak` keeps the data and `mise run teardown` removes it.

### Signup

Public signup is closed by default. The `/signup` page shows a message and the
"Create account" links are hidden. Set `SIGNUP_ENABLED=true` to open it. A new
account opens a session and lands on `/consent/welcome` before the site when the
consent feature is configured. The screen stays mandatory until the account
completes it.

Local development enables signup through `.envrc`, which mise and direnv load.
The Helm chart exposes `signup.enabled`, which defaults to `false`.

When signup is closed, create accounts with the admin API
(`PUT /api/v1/admin/users`, see the
[Helm chart README](./helm/sklein-bibliography-corpus-indexer/README.md#managing-users-idempotent-gitops))
or `pnpm add-user`.

### Sign-in code

When `LOGIN_CODE_ENABLED=true`, the sign-in email also contains a 6-digit code.
The user can click the magic link or type the code. The code helps when the
email is opened on another device, and when a mail scanner opens the magic link
first.

The code expires after 10 minutes. Only the latest code for an account is
valid: requesting a new email invalidates the previous code. After 5 wrong
attempts, the code is invalidated. The login throttle also counts wrong codes
with `login_attempts.action = 'login_code'`.

Local development enables the code through `.envrc`. The Helm chart exposes
`loginCode.enabled`, which defaults to `false`.

### Invitations

Invitations are off by default. Set `INVITATIONS_ENABLED=true` to open
`/invitations` and to accept invitation links. The local `.envrc` and the
deployment playground enable them.

Each user has `users.invitation_quota`: `-1` allows an unlimited number of
active invitations, `0` forbids invitations, and `N > 0` allows `N` active
invitations. An invitation is active while it is awaiting moderation, pending
or accepted. An expired, rejected or revoked invitation frees its slot.

The page is available only to users whose `invitation_quota` is not `0`. Open
`/invitations` to create an invitation. The form takes a first name, a last
name, an optional email, an optional phone, and the language of the invited
account. The phone number is stored for information only; no SMS is sent. The
inviter also chooses the invitation rights of the invited person: none, a
limited number, or unlimited. The granted number cannot exceed the inviter's own
quota. The invitation email uses the chosen language, and the accepted account
starts in it. The link is valid for 15 days. When the form has an email, the
inviter can send the link by email; the link can also be copied from the page or
from the invitations list.

Each card shows the dates of the invitation emails sent; a resend adds another
date.

The page lists every invitation with its status (`awaiting_moderation`,
`pending`, `accepted`, `expired`, `rejected`, `revoked`) and shows the private
invitation tree: the inviter, the current account, and all descendants.
Siblings are never shown.

The invited person opens the link at `/invitations/accept/<token>`. The page
opens in the invitation language. The form has a preferred language field,
preset to that language; the chosen language is saved in the new account's
preferences. The email comes from the invitation, or the person enters it when
the invitation has none. The password is optional: without a password, the
person signs in with a magic link sent by email. Accepting an invitation works
even when `SIGNUP_ENABLED=false`. After acceptance, the account opens a session
and lands on `/consent/welcome` before the site when the consent feature is
configured. The screen stays mandatory until the account completes it.

Manage invitation rights:

```bash
$ pnpm add-user --email=user@example.com --invitation-quota=unlimited
$ pnpm set-invitation-quota --email=user@example.com --quota=5
$ pnpm set-invitation-quota --email=user@example.com --quota=0
```

The admin API accepts `invitation_quota` in `PATCH /api/v1/admin/users/{id}`
(`-1` means unlimited) and in the bulk sync `PUT /api/v1/admin/users/sync`. The
sync also accepts `is_admin`, `is_active` and `invited_by_email`. An omitted
role field keeps the stored value on an existing account; declare `false` or
`0` to take a right back. The single-user upsert (`PUT /api/v1/admin/users`)
does not accept role fields. See the
[Helm chart README](./helm/sklein-bibliography-corpus-indexer/README.md#declaring-roles-and-invitation-lineage)
for the lineage rules.

A moderator (`users.is_admin = true`) can change another user's quota on
`/admin/users`. The page shows the current quota and the number of active
invitations. A moderator cannot change their own quota: use the CLI or the admin
API instead. Lowering a quota below the number of active invitations does not
revoke the active invitations; it blocks new invitations until the count drops.

When `INVITATIONS_ENABLED` is off, `/invitations` and
`/invitations/accept/<token>` return 404. Existing rows and rights remain in the
database.

### Invitation moderation

Set `INVITATIONS_MODERATION_ENABLED=true` to make new invitations wait for an
administrator. A waiting invitation does not work until it is approved. The
link is then valid for 15 days. The waiting invitation must be approved within
15 days of its creation.

The admin opens `/admin/invitations`. The account needs `users.is_admin = true`.
Set it with `PATCH /api/v1/admin/users/{id}` and `"is_admin": true`, with
`pnpm add-user --admin`, or use the demo seed (Alice).

An invitation created by an administrator does not wait for approval. Its link
works immediately, and the invitation email is sent at once when the creator
asked for it. The administrator creates the invitation on `/invitations`, and
`create_invitation` approves it at creation.

The approval sends the invitation email when the inviter requested it, then
notifies the creator. The queue can also be handled through
`GET /api/v1/admin/invitations`, `POST /api/v1/admin/invitations/{id}/approve`
and `POST /api/v1/admin/invitations/{id}/reject`.

The inviter can add an optional message to the moderator. It is visible only in
the moderation queue and the admin notification email. It never appears in the
invitation email, the acceptance page or the inviter's own cards.

Set `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_EMAIL` to receive an email when a
new invitation enters the queue. The same address must name an active
administrator account: content nodes imported with the shared admin token are
attributed to it. The value is optional; the admin page still lists the queue.

### Consent collection

The consent declarations are stored in PostgreSQL. A YAML file remains the
GitOps input: the first boot synchronizes it into `consent_config_versions`, and
`pnpm consent:sync` applies later changes without a restart. Set
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_CONSENT_CONFIG` to its path; the local
`.envrc` points to [`config/consent.example.yaml`](config/consent.example.yaml).
If the variable is unset and the database has no configuration, the feature is
off. If the file is invalid, the server refuses to start.

Check a file before a deployment:

```bash
$ pnpm consent:validate config/consent.example.yaml
```

Upload a change to a running application:

```bash
$ pnpm consent:sync --file=config/consent.example.yaml --url=https://app.example.com
```

The command uses `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN` by default. The
server validates the YAML, merges the per-consent availability date and stores a
new configuration version; every instance reloads through `pg_notify`.

A consent is a boolean or a single choice. It can be required immediately,
required with a grace (`grace: { days: 7 }` or `{ connections: 5 }`) and a
`default`, or optional. While pending, the default applies and the private
layout shows a banner; at the threshold, the next private request shows the
wall. The banner's "Later" hides it for `banner_snooze_minutes`. A refusal of a
required boolean with `refusal_blocks` destroys the session.

A new account from signup or invitation acceptance lands on `/consent/welcome`.
The page requires an answer to every required consent, even one still pending
because of its grace; optional consents may stay unanswered. The page then goes
to `/`. The site keeps the account on that screen until it is completed.
Existing accounts and accounts created by the admin API, the CLI or the seed are
marked complete, so they keep their normal navigation.

Only `version` asks for a new answer. The content fingerprint and the
configuration revision are stored with the answer for the audit; a content
change without a version bump keeps the old answers valid, by design. Keep the
`id` stable when the wording changes.

`consent_answers`, `user_activity` and `consent_activity` store the proof and
the minimal state: one last-activity row per user and one connection counter
per current consent version. A connection is a visit after
`connection_gap_hours` (2h by default) without authenticated activity, measured
on `user_activity.last_seen_at`.

The `access_visibility` consent drives the activity audit. The administrator
sees site usage, visit durations and presence time ranges on `/admin/activity`
and per account on `/admin/users/[id]/activity`. Each user sees the same data
and the list of administrator consultations on `/my/activity`. The consent has
three optional levels: `precise` (visits and 15-minute presence slots), `daily`
(active days and visit count) and `none` (nothing recorded). The effective value
decides what is written at capture time. There is no page-level detail and no
automatic purge for now; data is kept until account deletion, a lower level or a
withdrawal. See [`docs/agents/activity.md`](docs/agents/activity.md).

The signed-in `/stats` page shows anonymous traffic totals: active and new
accounts and invitations sent, with daily, weekly and monthly charts. Past active
counts come from `site_daily_stats`, written daily without user identifiers; see
[`docs/agents/stats.md`](docs/agents/stats.md).

A consuming project can still call
`get_user_effective_consent(_user_id, _consent_id, _locale)` and apply the value
in its own stored function or job.

After deploying this configuration to an existing database, apply the updated
YAML with `pnpm consent:sync`: the mounted file is ignored once the database has
a configuration. The privacy statement about the audit lives in the instance
`privacy` page; the repository fixtures are in
`fixtures/pages/en/privacy.md` and `fixtures/pages/fr/privacy.md`.

The gate covers the private pages, the MCP read-only API and the OPDS routes.
The OPDS clients authenticate with HTTP Basic after the hook, so
`requireOpdsUser` repeats the consent check and returns a `403` text response
when a consent blocks.

Helm: `consent.enabled`, `consent.config` (inline YAML) or
`consent.existingConfigMap`. The chart mounts the file at
`/etc/sklein-bibliography-corpus-indexer/consent.yaml`; after the first deploy,
apply changes with `pnpm consent:sync`.

### Web application environment variables

The web application reads these variables at runtime. The defaults apply when a
variable is unset or empty.

- **Database**
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL` — PostgreSQL connection
    URL. No default; set it to a valid connection URL. The container image sets
    `postgres://postgres:postgres@postgres:5432/postgres`, and the dev stack
    exports the URL of the local container.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_SCHEMA` — schema the
    application reads and writes. Default `public`.
- **Admin API**
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN` — bearer token for
    `/api/v1/admin/*`. No default. The routes return 500 when it is unset or
    shorter than 32 characters.
- **Object storage (RustFS, S3-compatible)**
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT` — base URL of the S3 API.
    No default; the source file routes return 503 when it is unset.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_REGION` — S3 region. Default
    `us-east-1`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_BUCKET` — private bucket name. No
    default.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET` — private bucket for
    the instance pages. No default.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_IMPORTS_BUCKET` — private bucket for
    uploaded import sources and pipeline cache. No default.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ACCESS_KEY` — access key. No default.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_SECRET_KEY` — secret key. No default.
- **Open Library book metadata**
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_OPENLIBRARY_CONTACT` — contact email
    or URL included in the `User-Agent` sent to Open Library during the
    `metadata` stage. Default `contact@stephane-klein.info`.
- **Authentication**
  - `AUTHELIA_ISSUER`, `AUTHELIA_CLIENT_ID`, `AUTHELIA_CLIENT_SECRET` — OIDC
    settings for Authelia. No default; sign-in stays disabled when one of them is
    missing.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN` — public origin of the site. It
    builds the OIDC callback URL, the invitation links, the citation URLs
    returned by the MCP server and the OAuth issuer. ChatGPT requires an HTTPS
    public origin. Default `http://localhost:5173`.
  - `LOGIN_MAX_ATTEMPTS` — failed sign-in attempts allowed per IP address and
    per email address. Default `5`.
  - `LOGIN_WINDOW_MS` — window of the sign-in throttle, in milliseconds. Default
    `900000` (15 minutes).
  - `SIGNUP_ENABLED` — public signup. Only the literal `true` opens it; any
    other value, or an unset variable, keeps it closed. Default empty.
  - `LOGIN_CODE_ENABLED` — adds a 6-digit code to the sign-in email. Only the
    literal `true` opens it; any other value, or an unset variable, keeps it
    closed. Default empty.
  - `INVITATIONS_ENABLED` — user invitations and the `/invitations` page. Only
    the literal `true` opens them; any other value, or an unset variable, keeps
    them closed. Default empty.
  - `INVITATIONS_MODERATION_ENABLED` — new invitations wait for an administrator
    on `/admin/invitations`. Only the literal `true` opens it; any other value,
    or an unset variable, keeps it closed. Default empty.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_EMAIL` — receives an email when an
    invitation enters the moderation queue. It must name an active
    administrator account; content nodes imported with the shared admin token
    are attributed to it. No default; the admin page still lists the queue.
- **Consent**
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_CONSENT_CONFIG` — path to the consent
    YAML file. No default; when it is unset and the database has no
    configuration, consent collection is off.
- **Statistics**
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_PUBLIC_LAUNCH_DATE` — public launch date
    shown as a milestone on `/stats`, in `YYYY-MM-DD` format. No default; when
    it is unset or invalid, the milestone is hidden.
- **Mail**
  - `SMTP_HOST` — SMTP host. Default empty, which disables email sending.
  - `SMTP_PORT` — SMTP port. Default `587`.
  - `SMTP_USER` — SMTP user. Default empty, which disables authentication.
  - `SMTP_PASS` — SMTP password. Default empty.
  - `SMTP_SECURE` — implicit TLS. Only the value `true` enables it. Default empty
    (`false`).
  - `EMAIL_FROM` — sender address. Default `noreply@example.com`.
  - `TEST_EMAIL_TO` — default recipient of
    `POST /api/v1/admin/send-test-mail`. No default; the request body must
    provide `to` when it is unset.
- **Embeddings**
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_PROVIDER` — embedding
    provider, `voyage` or `openai`. Default `voyage`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_MODEL` — document model.
    Default `voyage-4` for Voyage and `text-embedding-3-small` for OpenAI.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_QUERY_MODEL` — query model.
    Default `voyage-4-lite` for Voyage and the document model for OpenAI.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_DIMENSION` — vector
    dimension. Default `1024` for Voyage and `1536` for OpenAI.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_BASE_URL` — provider base
    URL. No default.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_API_KEY` — provider API
    key. No default; the embedding endpoints fail without it.
- **LLM calls**
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER` — LLM provider,
    `openrouter` or `mistral`. Default `openrouter`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_MODEL` — model name. Default
    `tencent/hy4-flash` for OpenRouter and `mistral-5-nano` for Mistral.
    `tencent/hy4.1-flash` is the OpenRouter fallback model.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_REASONING_EFFORT` — reasoning
    effort. When unset, the model default applies: `none` for
    `tencent/hy4-flash` and `tencent/hy4.1-flash`, `low` for `mistral-5-nano`.
    Supported values for `mistral-5-nano` are `low`, `high` and `max`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL` — API base URL. Default
    `https://openrouter.ai/api/v1` for OpenRouter and `https://api.mistral.ai`
    for Mistral. For Mistral, the client adds `/v1` when it is absent.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_TIMEOUT_SECONDS` — timeout of one
    API attempt, in seconds. Default `300`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY` — provider API key. No
    default; the Open Library match and EPUB role fallbacks are skipped without
    it. PDF and YouTube imports are refused without it.
- **YouTube imports**
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_YT_DLP_PATH` — path of the `yt-dlp`
    program. Default `yt-dlp`, found on the `PATH`. The container image
    contains it. Install it on your machine to import a video locally.
- **MCP read-only server**
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_READONLY_POSTGRES_PASSWORD` —
    password of the reader role. No default; the endpoint returns 503 when it is
    unset.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_READONLY_POSTGRES_ROLE` — reader
    role name. Default `sklein_bibliography_mcp_reader`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_MAX_OUTPUT_CHARS` — maximum
    output size in characters. Default `200000`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_DEFAULT_MAX_OUTPUT_CHARS` —
    default output size in characters. Default `50000`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_MAX_QUERY_CHARS` — maximum query
    size in characters. Default `100000`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_MAX_VECTORIZE_TEXTS` — maximum
    distinct texts per `vectorize()` query. Default `8`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_MAX_VECTORIZE_TEXT_CHARS` —
    maximum length of one `vectorize()` text. Default `2000`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_LARGE_RESULT_ROWS` — row count
    that triggers the large-result warning. Default `50`.
- **Jobs**
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_WORKER_MODE` — set to `in-process` to
    start the job worker inside the web process. Default empty.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_MAIL_CONCURRENCY` — number of
    concurrent worker loops for the `mail` queue. Default `20`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_IMPORT_CONCURRENCY` — number of
    concurrent worker loops for the `import` queue. Default `10`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_HEARTBEAT_SECONDS` — heartbeat
    interval while a job runs. Default `30`.
  - `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_LOCK_TIMEOUT_SECONDS` — delay before
    a stopped heartbeat is recovered. Default `120`.
- **Runtime**
  - `NODE_ENV` — `production` switches the logs from `debug` to `info` and marks
    the session cookie `Secure`. No default; any other value behaves like
    development.
  - `PORT` — HTTP port (adapter-node). Default `3000`.
  - `HOST` — HTTP bind address (adapter-node). Default `0.0.0.0`.
  - `BODY_SIZE_LIMIT` — maximum request body size (adapter-node). Default
    `512K`; the container image sets `256M` so a source file upload can pass.
  - `ADDRESS_HEADER` — header that carries the client IP (adapter-node). No
    default; set it to `x-forwarded-for` behind a reverse proxy so the login
    throttle sees the real client IP.

### Jobs and cron

The queue is stored in PostgreSQL. See
[ADR 012](docs/decisions/2026-12_012-postgresql-job-queue.md) and
[`docs/agents/jobs.md`](docs/agents/jobs.md).

The web process starts no worker by default. The Helm chart sets `worker.mode` to
`in-process`, so the deployed web pod runs the worker. Outside the chart, set
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_WORKER_MODE=in-process` on the web process.
For a separate worker, run `pnpm worker` in development or `entrypoint.sh worker`
in production. The Helm chart can run it in a dedicated optional Deployment with
`worker.deployment.enabled=true`; see the
[chart README](helm/sklein-bibliography-corpus-indexer/README.md#job-worker). In
development, `pitchfork start worker` starts the same daemon. Pitchfork watches
the worker source files and restarts it when they change.

Handlers are declared in `src/lib/server/jobs/handlers.js` and cron schedules in
`src/lib/server/jobs/schedules.js`. The `stats.daily` schedule records yesterday's
anonymous traffic totals at 00:15 Europe/Paris. Call `enqueueJob` from server
code; there is no jobs REST endpoint.

### Command-line client

The commands below come from the `@stephane-klein/sklein-bibliography-corpus-indexer-cli`
package, in [`packages/cli`](./packages/cli). The repository depends on it through
the pnpm workspace, so `pnpm install` puts the
`sklein-bibliography-corpus-indexer` command on the `PATH` when mise is
active, and that command runs the same code that is published to npm. In a shell
where mise is not active, run it with
`pnpm exec sklein-bibliography-corpus-indexer …`.

The path argument is required: pass `contents/single-document-texts`,
`contents/books`, any other folder of standalone Markdown documents, a
subdirectory of these, or a single Markdown file. The CLI finds the `contents/`
directory by walking up from that path; `--contents-dir` overrides the search.

The webapp URL and the admin token come from `--url` and `--token`, then from
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_URL` and
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_TOKEN`. See
[`packages/cli/README.md`](./packages/cli/README.md) for installation and
reference.

### Importing corpus contents

`sklein-bibliography-corpus-indexer import-single-documents` loads
standalone Markdown files into `hierarchical_content_nodes` and, when a
`.md.yaml` sidecar and its `.md.embeddings.bin` exist, imports the chunks into
`content_chunks`. The command accepts a directory or a single Markdown file:

```bash
$ sklein-bibliography-corpus-indexer import-single-documents contents/single-document-texts
$ sklein-bibliography-corpus-indexer import-single-documents contents/single-document-texts/mr-phi
$ sklein-bibliography-corpus-indexer import-single-documents contents/single-document-texts/mr-phi/2017-05-24_le-principe-de-condorcet-1-2-une-norme-democratique-grain-de-philo-9.fr.md
$ sklein-bibliography-corpus-indexer import-single-documents contents/single-document-texts/mr-phi --dry-run
```

`sklein-bibliography-corpus-indexer import-books` imports the books under
`contents/books/`. It reads each book's `config.yaml` (title, slug, nanoid,
bibliography, excluded files) and the Markdown files under `markdown/`, builds the
work/part/chapter tree from their `path` and their `00-index.md` pages, and sends
it to the same sync endpoint. When a section has a `.md.yaml` sidecar and its
`.md.embeddings.bin`, the command also imports its chunks:

```bash
$ sklein-bibliography-corpus-indexer import-books contents/books
$ sklein-bibliography-corpus-indexer import-books contents/books/an-inquiry-into-the-nature-and-causes-of-the-wealth-of-nations-by-smith-and-garnier --dry-run
$ sklein-bibliography-corpus-indexer import-books contents/books --skip-embeddings
$ sklein-bibliography-corpus-indexer import-books contents/books --require-embeddings
$ sklein-bibliography-corpus-indexer import-books contents/books --skip-source-files
```

The webapp must be running with the migrations applied. The CLI sends each
document to `PUT /api/v1/admin/hierarchical-content-nodes/sync`, uploads the
book's EPUB/PDF source files, then sends the chunks to
`PUT /api/v1/admin/hierarchical-content-chunks/sync`.

A source can declare a stable `nanoid` in its frontmatter, or in `config.yaml`
for a book root. The import stores it, so a link to `/documents/<nanoid>/`
survives a re-import and a rebuild of the corpus tables. Without it, the
database generates the nanoid at insert time. Run
`sklein-bibliography-corpus-indexer assign-nanoids contents` to write the
nanoids the database already assigned back into the sources.

`--prune` removes rows whose source file no longer exists. It only works with a
directory. `--skip-embeddings` imports documents only. `--require-embeddings`
fails when a document has no sidecar. By default, a document without a sidecar
is imported and its embeddings are reported as missing. `--skip-source-files`
keeps the EPUB/PDF files off the object storage.

### Object storage (RustFS)

The EPUB and PDF source files of the books live in a private S3-compatible
bucket. RustFS serves the bucket in development and in the Helm chart. The
browser never talks to RustFS: the application streams downloads through an
authenticated route.

The local stack starts RustFS with Podman Compose. Pitchfork waits for its
health endpoint, then `src/ensure-bucket.js` creates the buckets and uploads
`cache/README.md` into the imports bucket. The object key of a source file is
`books/<book-slug>/<file-name>`.

```bash
# Console URL and development credentials (Pitchfork proxy when available).
$ mise run rustfs-console-url

# Create the bucket without starting the whole stack.
$ mise run ensure-bucket

# Put, get and delete a small object to check the connection.
$ mise run test-rustfs

# Upload the source files of the local books.
$ sklein-bibliography-corpus-indexer import-books contents/books
```

The `import-books` command reads the top-level `.epub` and `.pdf` files of each
book directory. It computes their SHA-256, streams them to
`PUT /api/v1/admin/hierarchical-content-nodes/<slug>/source-files/<file-name>`,
and records the metadata in `content_node_source_files`. Re-running the import
does not upload an unchanged file again.

A PDF source file has two actions: `view` and `download`. `view` opens the
browser's PDF viewer; `download` sends the file with `Content-Disposition:
attachment`. An EPUB is download-only: browsers cannot render it natively.

The application keeps working when the S3 variables are unset: the corpus pages
render without source file links, and the upload and download routes return
`503`. See [`docs/agents/storage.md`](docs/agents/storage.md) for the Helm
configuration, the backup procedure and the troubleshooting notes.

### Content pages and slideshows listed in the footer

The application can publish content pages that are specific to each instance of
`sklein-bibliography-corpus-indexer`. The pages live in a private RustFS bucket
and appear in the footer when their frontmatter asks for it.

The same bucket holds slideshows. A slideshow is a separate Markdown file with
`type: slide` and a `slug` in its frontmatter. It opens as a full-page deck at
`/slides/<slug>/`. The folder in `<lang>/<page-slug>/slides.md` names the footer
page it attaches to. A flat `<lang>/<file>.md` with `type: slide` attaches only
when its frontmatter carries `page: <page-slug>`. The deck has a fullscreen
button, and the `F` key toggles fullscreen. In fullscreen, the controls hide and
reappear when the pointer moves. The slide uses a fixed 1280 by 720 pixel layout,
scaled to fit the viewport like Reveal.js.

You can test the system locally, in development mode, with the following
command:

```bash
$ mise run upload-dev-pages
```

The task uploads `fixtures/pages/` and refreshes the cache. Pass another folder
as the first argument; the path is relative to the repository root:

```bash
$ mise run upload-dev-pages path/to/pages
```

See [`docs/agents/pages.md`](docs/agents/pages.md) for the frontmatter,
visibility and footer rules.

### KOReader OPDS catalog

The application serves a dynamic OPDS catalog of the books that have an EPUB or
PDF source file. The feed is built from PostgreSQL on each request, and the
files are streamed from RustFS. There is no static export.

- `GET /opds` — navigation feed, to add in KOReader.
- `GET /opds/books?page=N` — acquisition feed, 50 books per page.
- `GET /opds/download/<file-id>` — EPUB or PDF download.

KOReader uses HTTP Basic. Set the user name to the account email and the
password to the account password or an API token. Serve the endpoint over
HTTPS. An OIDC-only account can set a local password from `/my/password`.

Open `https://<host>/opds` in a browser to read the setup page. The same URL
returns the Atom feed to KOReader, because SvelteKit chooses the page only for
requests that accept `text/html`.

```text
KOReader → OPDS catalog → add catalog
URL:      https://<host>/opds
Username: <account email>
Password: <account password or API token>
```

For a terminal client test, run `mise run shelfline` after
`pitchfork start webapp`. The task uses the development seed account and stores
downloads in `tmp/shelfline/library`.

The catalog does not include the standalone Markdown documents yet, because
they have no EPUB file. Covers, OPDS search and progress synchronization are
not implemented. See [`docs/agents/opds.md`](docs/agents/opds.md) for the setup,
the troubleshooting and the security notes.

### Derived documents

A Markdown file with a `derivative` frontmatter block is imported as a derived
content node. The block declares its `kind`, an optional `variant`, and its
`sources` by `slug` or `nanoid`. The sync endpoint stores the links in
`content_node_sources`.

The CLI accepts derived files in `contents/derived/` or any other folder outside
`books/`. The `derived/` folder is a convention, not a rule. See the
[CLI README](./packages/cli/README.md#document-frontmatter) for the frontmatter
format and the slug rules.

```bash
$ sklein-bibliography-corpus-indexer generate-sidecars contents/derived
$ sklein-bibliography-corpus-indexer generate-embeddings contents/derived
$ sklein-bibliography-corpus-indexer import-single-documents contents/derived
```

### Collections

A user can publish a collection: a page that presents several books and
documents and explains the grouping. The admin CLI imports it; there is no
browser editor yet.

```text
collections/
└── democratie/
    ├── config.yaml
    └── body.html
```

```bash
$ sklein-bibliography-corpus-indexer import-collections collections --dry-run
$ sklein-bibliography-corpus-indexer import-collections collections
$ sklein-bibliography-corpus-indexer delete-collection <nanoid> --dry-run
$ sklein-bibliography-corpus-indexer delete-collection <nanoid>
```

The command prints the page URL, for example
`https://example.com/collections/<nanoid>/democratie/`. The `delete-collection`
command removes one page by the nanoid it printed. The body is a semantic
HTML fragment with no image, inline style, iframe or script. The application CSP
blocks scripts and framing. The `/collections/` page lists every collection with
its owner and item count.

The MCP server exposes the collection to a RAG client: `listCollections` lists
the token owner's collections, `readCollection` reads one, and `semanticSearch`
accepts a `collection_nanoid`, `collection_slug` or `collection_url` to limit
the search to that collection. See
[`docs/agents/collections.md`](./docs/agents/collections.md).

### Searching documents

The `/documents/` page searches the document catalog with BM25. Enable
"Semantic search" to embed the query with Voyage and fuse the best matching
chunks with the BM25 ranking. Query vectors are cached in `query_embedding_cache`,
keyed by the normalized query, the provider, the model and the dimension. The
page falls back to BM25 when Voyage, the cache, or the `content_chunks` table is
unavailable.

The page shows source documents by default. The Content filter switches to all
content or to derivatives only. A derived document's page shows its genre and
the source documents it comes from.

The number of results per page follows the browser window height. The
automatic fit shows at least 25 results, and the page scrolls when the window
is too short. The client measures the rendered rows and reloads the page with
a `page_size` parameter. The pagination stays on the server. A selector above
the results chooses a fixed page size; the choice is stored in the browser.

### Generating sidecars

`sklein-bibliography-corpus-indexer generate-sidecars` writes one `.md.yaml`
sidecar next to each Markdown document under `contents/single-document-texts` or
`contents/books`. The command accepts a directory or a single Markdown file:

```bash
$ sklein-bibliography-corpus-indexer generate-sidecars contents/single-document-texts
$ sklein-bibliography-corpus-indexer generate-sidecars contents/single-document-texts/mr-phi
$ sklein-bibliography-corpus-indexer generate-sidecars contents/single-document-texts/mr-phi/2017-05-24_le-principe-de-condorcet-1-2-une-norme-democratique-grain-de-philo-9.fr.md
$ sklein-bibliography-corpus-indexer generate-sidecars contents/books
$ sklein-bibliography-corpus-indexer generate-sidecars contents/books/principales-of-political-economy-by-john-stuart-mill --dry-run
$ sklein-bibliography-corpus-indexer generate-sidecars contents/single-document-texts --force
```

The command does not vectorize anything. It splits each document into
paragraphs, counts tokens with the `cl100k_base` tokenizer, and stores the
result in `source.md.yaml` next to `source.md`. The file contains a `manifest`
section and a `chunks` list; each chunk has its heading path and token count.
For a book section, the heading path starts with the book breadcrumb built from
`config.yaml.title` and the `00-index.md` pages, for example
`Book I. Production. > Chapter III. Of Capital. > § 1. ...`.

By default, the command skips a sidecar when its manifest has the same source
hash, schema version, tokenizer, threshold and splitter, and when the number of
chunks matches `chunk_count`. `--force` regenerates every sidecar. `--dry-run`
reports what would be written without writing.

`yq` reads the sidecars directly:

```bash
$ yq '.' contents/single-document-texts/mr-phi/2017-05-24_le-principe-de-condorcet-1-2-une-norme-democratique-grain-de-philo-9.fr.md.yaml
$ yq '.chunks[] | [.chunk_index, .content_token_count, .heading_path] | @tsv' contents/single-document-texts/mr-phi/2017-05-24_le-principe-de-condorcet-1-2-une-norme-democratique-grain-de-philo-9.fr.md.yaml
$ yq -o=json '.' contents/single-document-texts/mr-phi/2017-05-24_le-principe-de-condorcet-1-2-une-norme-democratique-grain-de-philo-9.fr.md.yaml | jq .
```

The command respects each book's `config.exclude` list. A Markdown file listed
there gets no sidecar, because the node import does not create a node for it.

### Generating embeddings

`sklein-bibliography-corpus-indexer generate-embeddings` reads the `.md.yaml`
sidecars, asks the webapp for vectors, and writes one `.md.embeddings.bin` file
next to each sidecar. The command does not write to PostgreSQL.

The webapp must be running with a Voyage API key:

```bash
$ export SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_API_KEY="pa-..."
```

Generate the sidecars first, then the embeddings:

```bash
$ sklein-bibliography-corpus-indexer generate-sidecars contents/single-document-texts
$ sklein-bibliography-corpus-indexer generate-embeddings contents/single-document-texts
$ sklein-bibliography-corpus-indexer generate-embeddings contents/single-document-texts/mr-phi
$ sklein-bibliography-corpus-indexer generate-sidecars contents/books
$ sklein-bibliography-corpus-indexer generate-embeddings contents/books
$ sklein-bibliography-corpus-indexer generate-embeddings contents/single-document-texts --dry-run
$ sklein-bibliography-corpus-indexer generate-embeddings contents/single-document-texts --force
```

The CLI calls `GET /api/v1/admin/embeddings` to read the document model and
dimension, then `POST /api/v1/admin/embeddings` with `input_type: "document"` and
one document's chunks. The webapp calls Voyage with AI SDK, and the API key never
leaves the server.

The document model is `voyage-4` with 1024 dimensions. Queries use
`voyage-4-lite`; both models share the same embedding space, so you can change
the query model without reindexing. The webapp returns `query_model` in the
embedding configuration for the future search endpoint.

Each binary file starts with a JSON header line (format, provider, model,
dimension, chunk count, source hash, input format, input type, strategy and
cost) followed by Float32LE vectors. The YAML manifest stores
`embedding_provider`, `embedding_model`, `dimension`, `embedding_file`,
`embedding_format`, `embedding_input_format`, `embedding_input_type` and
`embedding_strategy`.

The `cost` block records the number of tokens, the amount in US dollars and the
price per million tokens used at generation time:

```json
"cost": {
  "amount_usd": 0.0001518,
  "basis": "list_price",
  "tokens": 2530,
  "price_per_million_tokens_usd": 0.06
}
```

The amount is the list price. Voyage's 200 million free tokens are not deducted,
so the value is an estimate of what the call would cost, not the billed amount.
Prices are hardcoded in `src/lib/server/embedding.js` for `voyage-4`
($0.06 per million tokens) and `voyage-4-lite` ($0.02 per million tokens). Any
other model gives a null cost, and the command reports the total as partial.

The command prints the tokens and the total cost of the calls it made. Files
skipped because their embeddings are current do not add to that total.
`--dry-run` makes no call, so it prints a null cost.

By default, the command skips a document when the manifest and the binary header
match the source hash, the provider, the model, the dimension and the embedding
strategy. `--force` regenerates everything. Existing binary files without a
`cost` block stay valid; run
`sklein-bibliography-corpus-indexer generate-embeddings contents/single-document-texts --force`
once to add the metadata to the whole corpus. `--dry-run` reports what would be
embedded without generating vectors.

The embedding input is `heading_path + "\n\n" + text`. `text` stays the exact
paragraph used for display and BM25.

Override the defaults with
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_PROVIDER`,
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_MODEL`,
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_QUERY_MODEL`,
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_DIMENSION` and optionally
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_BASE_URL`. Set
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_PROVIDER=openai` to use OpenAI
instead of Voyage.

### MCP read-only server

The application exposes a read-only MCP endpoint at `/mcp/readonly/`. It lets an
MCP client run read-only SQL against the corpus and, when the query needs a
vector, call a virtual `vectorize('...')` function. The public documentation page
is `/mcp/`.

The endpoint accepts two kinds of Bearer credentials.

- An **API token** for clients that send a static header. Create one in
  `/mcp/tokens/`, then configure the client. A signed-in user can also follow the
  guided setup on `/welcome/`: create the token, configure a client, and run a
  first tool call.
- An **OAuth 2.1 access token** for clients that discover an authorization
  server. ChatGPT and Claude.ai use this path. The client registers itself,
  opens the consent page and receives the token. The user copies nothing. The
  scope is `mcp:read`: search, read documents and collections, and run read-only
  SQL. The user can revoke the access on `/mcp/connections/`.

For ChatGPT, open Plugins, add a custom MCP server, enter
`https://your-host/mcp/readonly/` and choose OAuth. Custom MCP servers in ChatGPT
require a Business or Enterprise workspace. The discovery document is at
`https://your-host/.well-known/oauth-protected-resource/mcp/readonly`.

```json
{
  "mcpServers": {
    "bibliography": {
      "type": "http",
      "url": "https://your-host/mcp/readonly/",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

Use the trailing slash: the OAuth resource identifier is `/mcp/readonly/`. The
endpoint also answers without the slash.

#### Test the OAuth flow locally

After `mise install` and `pitchfork start webapp`, run:

```bash
$ mise run mcp-oauth-test
```

The task applies the local migration, checks the discovery documents and starts
the Inspector daemon, then prints the stable Inspector URL and the steps. The
MCP endpoint is the workspace proxy URL, for example
`https://webapp.workspace1.sklein-bibliography-corpus-rag-manager.sklein-devbox-dev.devbox.sklein.xyz/mcp/readonly/`.
Follow the step-by-step guide in
[`docs/agents/mcp-inspector.md`](docs/agents/mcp-inspector.md).

Run `mise run mcp-inspector` to start or check the daemon and print the
instructions. Use `mise run mcp-inspector-local` for the foreground Inspector
on `127.0.0.1:6274`.

To run only the read-only discovery check:

```bash
$ mise run mcp-oauth-check
```

ChatGPT itself needs a public HTTPS URL and a Business or Enterprise workspace.
The Inspector test uses the private Pitchfork proxy URL, or localhost when
Pitchfork is not running.

The server exposes five tools. All five require a `purpose` string for the
access log.

- `semanticSearch` searches the corpus by meaning. It runs BM25 over documents
  and vector search over paragraph chunks, fuses the rankings with Reciprocal
  Rank Fusion, and returns the best matching passage for each document. Each result
  carries `content_node_id`, `nanoid`, `chunk_index`, `heading_path`, `kind`,
  `source_url`, an excerpt and a `url` that opens the passage on the site, so a
  follow-up SQL query can read the full text. It accepts `query`, optional
  `authors`, `title` and `kind` filters (`book` or `document`), `page` and `limit`
  (default 10, max 20). A `collection_nanoid`, `collection_slug` or
  `collection_url` limits the search to one collection.
- `listCollections` lists the token owner's collections with their nanoid, slug,
  title, item count and URL. Use it to discover a collection reference.
- `readCollection` reads one collection by nanoid, slug or URL. It returns the
  title, the document list and the HTML body converted to text, in pages.
- `readDocument` reads one content node as Markdown, in pages, by `nanoid`. It
  returns one page and a `next_offset`; a container (a book or a part) returns
  its section outline. Use the `nanoid` from `semanticSearch`.
- `readOnlySqlQuery` accepts one `SELECT`, `WITH ... SELECT` or
  `EXPLAIN SELECT` statement. Use it for drill-down and custom queries. The
  optional `jit` boolean forces (`true`) or disables (`false`) JIT compilation
  for that call; omit it to use the server default.

A typical `semanticSearch` call:

```json
{
  "name": "semanticSearch",
  "arguments": {
    "query": "limites de l'utilitarisme",
    "authors": ["Thibaut Giraud"],
    "limit": 10,
    "purpose": "Find passages about the limits of utilitarianism"
  }
}
```

A typical `readDocument` call:

```json
{
  "name": "readDocument",
  "arguments": {
    "nanoid": "my1nmzqi10",
    "maxCharacters": 20000,
    "purpose": "Read the document to answer the question"
  }
}
```

`readDocument` returns raw Markdown. The first line is an HTML comment with the
pagination metadata, for example
`<!-- readDocument nanoid=my1nmzqi10 offset=0 next_offset=20000 total_chars=12480 container=false url=https://.../documents/my1nmzqi10/ -->`.
The `url` field is present when the public origin is known. Call it again with
`offset` set to `next_offset` to read the next page.

`semanticSearch` runs fixed SQL through the application database role, because
it does not accept SQL from the client. `readOnlySqlQuery` remains the only path
for arbitrary SQL and keeps using the dedicated reader role. If the embedding
provider is unavailable, `semanticSearch` falls back to BM25 and reports
`semantic_error` in its response. `semantic_error` distinguishes `no-vectors`,
`filtered-out`, `no-matches` and `unavailable`; the response also carries
`filters`, `semantic_diagnostics` and a `next_step` hint that explains an empty
result or points to the returned `content_node_id`/`chunk_index` passages.

`vectorize('some text')` is not a PostgreSQL function. The MCP server finds the
call in the SQL, embeds the literal text with the query model, replaces the call
with a `vector` literal, then executes the rewritten query. PostgreSQL never
sees `vectorize`.

```sql
SELECT c.content_node_id,
       n.title,
       c.heading_path,
       left(c.content, 500) AS excerpt,
       c.embedding <=> vectorize('le principe de condorcet') AS distance
  FROM content_chunks c
  JOIN hierarchical_content_nodes n ON n.id = c.content_node_id
 WHERE c.embedding IS NOT NULL
   AND c.embedding_model = 'voyage-4'
   AND c.embedding_strategy = 'standard'
 ORDER BY distance
 LIMIT 10;
```

The argument of `vectorize` must be one string literal. `vectorize(c.content)` is rejected
because the server cannot know the value before running the query. A query can
use at most 8 distinct texts, and each text is limited to 2000 characters.
Identical texts share one embedding call and one vector. Query embeddings reuse
the `query_embedding_cache` table.

`readOnlySqlQuery` appends a warning when a result has at least 50 rows and
selects `content` from `content_chunks` (or uses `SELECT *`). The warning
suggests reading only the `chunk_index` values returned by `semanticSearch`.
The threshold is configurable with
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_LARGE_RESULT_ROWS`.

It also appends a hint when the database spent at least 500 ms on a successful
query, with `LIMIT`, indexed filters and `EXPLAIN (ANALYZE, BUFFERS)` as the
next steps. The embedding time of `vectorize()` is excluded. Use
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_SLOW_QUERY_MS` to change the threshold.

The MCP server connects with a dedicated role,
`sklein_bibliography_mcp_reader` by default. `pnpm migrate` creates the role when
the application role is allowed to `CREATE ROLE`, then grants `SELECT` on
`hierarchical_content_nodes` and `content_chunks`. Set
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_READONLY_POSTGRES_PASSWORD` to
enable the endpoint; without it the endpoint returns 503. Override the role name
with
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_READONLY_POSTGRES_ROLE`.

Optional limits:

- `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_MAX_OUTPUT_CHARS` (default 200000)
- `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_DEFAULT_MAX_OUTPUT_CHARS` (default 50000)
- `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_MAX_QUERY_CHARS` (default 100000)
- `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_MAX_VECTORIZE_TEXTS` (default 8)
- `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_MAX_VECTORIZE_TEXT_CHARS` (default 2000)
- `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_LARGE_RESULT_ROWS` (default 50)

Each tool call is recorded in `mcp_access_log` and shown on `/mcp/log/`. The
page shows only the calls of the signed-in user. It shows the query as written,
the embedding calls, tokens and cost, but never the vector itself.

MCP sessions live in memory. The endpoint is meant for a single replica; a
multi-replica deployment needs a shared session store or sticky sessions.

### Testing the built version of the webapp locally

```bash
$ pitchfork start preview
```

Open http://localhost:4173 in your browser.

### Stopping and cleaning up

```bash
$ pitchfork stop --local      # stop the daemons (PostgreSQL volume preserved)
$ mise run teardown           # stop the daemons, remove containers and volumes (destructive, deletes PostgreSQL data)
```

## Build and push container image

```bash
$ mise run build-image
$ mise run login-ghcr
$ mise run push-image
```

Alternatively, build and push via a GitHub Action workflow (manual trigger).
Configure the repository settings once before the first run:

```bash
$ mise run setup-ghcr-actions
```

The task sets the `GHCR_USERNAME` variable with `gh variable set` and pushes
`GHCR_PAT` with `fnox push`. `fnox.toml` declares `GHCR_PAT` and the
`github-actions` push target.

Then trigger the workflow:

```bash
$ mise run ci-build-push-image
```

This runs the `build-push-image.yml` workflow through `gh workflow run`. The
workflow requires the `GHCR_PAT` secret (a PAT with `write:packages`) and the
`GHCR_USERNAME` variable.

Add `--wait` to wait for the workflow run to finish and fail if the build fails:

```bash
$ mise run ci-build-push-image --wait
```

## Deploy to production

```bash
$ mise run deploy-prod
```

The task first reads the chart version in `Chart.yaml` and compares it with the
latest published chart on GHCR. When the chart files changed since `main`
without a version bump, the task stops before it pushes `main`. When the local
chart is older than the published chart, the task stops with an error.

When the local chart version is newer, the task builds and pushes the image
through CI with `--wait`, publishes the chart with `mise run publish-chart`,
and stops. Update the instance chart version and configuration, then deploy the
instance. The task does not restart the production deployments.

When the chart versions are equal, the task builds and pushes the image through
CI with `--wait`, restarts the `webapp` and `worker` production deployments and
waits for their rollouts to finish.

It then reads the host from the production ingress and requests
`https://<host>/-/version.json`. The task succeeds when the response is HTTP 200
and its `gitHash` matches the published commit. It retries every 2 seconds for
30 seconds before failing.

The `worker` deployment is optional: when it does not exist, for example
because the worker runs in the web process, the script only restarts `webapp`.
The task reads `PROD_NAMESPACE` from `mise.local.toml`:

```toml
PROD_NAMESPACE = "<namespace>"
```

## Publish Helm chart

```bash
$ mise run login-ghcr-helm
$ mise run publish-chart
```

## Local monitoring stack (VictoriaMetrics + Grafana)

[`victoriametrics-grafana-test-dev/`](./victoriametrics-grafana-test-dev/)
contains a Podman Compose stack to test the metrics locally: VictoriaMetrics
scrapes `/-/metrics` and Grafana shows the result through provisioned dashboards.

```bash
$ pitchfork start grafana     # VictoriaMetrics + Grafana
```

Go to Grafana: <http://localhost:3001> — `admin` / `admin123`.
