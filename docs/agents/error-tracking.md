# Error tracking with Rustrak

The application sends error events to a Rustrak instance through the official
Sentry SDKs. The integration is optional: without a DSN, the application works
the same way and sends nothing.

- `@sentry/sveltekit` covers the browser and the SvelteKit server.
- `@sentry/node` covers the job worker.
- One Rustrak project serves the webapp and the worker. The tags `service`
  (`webapp` or `worker`) and `runtime` (`browser` or `node`) separate the
  events.

## Configuration

The chart exposes a `rustrak` block in `helm/sklein-bibliography-corpus-indexer/values.yaml`.
When `rustrak.enabled` is true, the shared `appEnv` helper injects these
variables into the webapp and the worker:

| Variable                                                | Source                                          |
| :------------------------------------------------------ | :---------------------------------------------- |
| `PUBLIC_RUSTRAK_DSN`                                    | Key `dsn` of the Secret `<release>-rustrak-dsn` |
| `PUBLIC_RUSTRAK_ENVIRONMENT`                            | `rustrak.environment`                           |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_RUSTRAK_INGEST_URL` | `rustrak.internalUrl`                           |

`src/env.js` declares the two public variables as runtime variables. The chart
can change them without rebuilding the image.

The browser keeps the canonical DSN and sends events to the same-origin route
`POST /-/sentry-tunnel`. The route forwards the envelope to the internal
Rustrak service. The server and the worker rebuild the DSN with the internal
URL. This avoids exposing Rustrak and avoids trusting an internal certificate in
the pods.

## Helm hook

A pre-install and pre-upgrade Job named `<release>-rustrak-hook` runs
`node src/rustrak-deploy-hook.js` with the application image. It runs before
the webapp and worker Deployments.

The script:

1. Finds the project by slug through `GET /api/projects?query=<slug>`.
2. Creates the project with `POST /api/projects` when it is missing.
3. Updates the project name, platform and `scrub_ip_addresses: true` through
   `PATCH /api/projects/{id}`.
4. Writes the DSN to the Secret `<release>-rustrak-dsn` with the Kubernetes API.
5. Uploads the source maps from `/app/sourcemaps/build/client` and
   `/app/sourcemaps/build/server` with `sentry-cli`.

The token comes from the Secret named by `rustrak.tokenSecret.name` and is read
only by the hook Job. The chart creates a ServiceAccount, a Role and a
RoleBinding for the Job. The Role can read and patch the DSN Secret and create
Secrets in the release namespace.

An error during the project or Secret steps fails the hook and blocks the
deployment. A source map upload error only writes a warning and does not block
the deployment.

The hook uses the internal URL for both the Rustrak API and `SENTRY_URL`. No
network access from the CI runner is needed.

## Generate a test error

An administrator can open `/admin/system` and click **Generate a server error**.
The page explains what the action does and what should appear. The same action
is available at `POST /api/v1/admin/generate-error` with the admin Bearer token.

Both paths throw `Generated error for error tracking test`. The global
`handleError` hook writes an `Unhandled error` log entry and captures the error
when error tracking is configured. The response is HTTP 500 by design. Repeated
calls share one issue because the message is identical; the request path tells
the admin page and the API apart.

## Data policy

The SDK uses `RUSTRAK_DATA_COLLECTION` in `src/lib/shared/rustrak.js`. All
automatic collection categories are off. `scrubRustrakEvent` removes the user,
the server name, `extra`, request bodies, cookies, headers, query strings and
environment fields. It strips query strings and fragments from URLs and redacts
the invitation token path. It also drops console breadcrumbs. The Rustrak project
setting `scrub_ip_addresses` removes the client IP address at ingest.

The integration does not attach a user identity. A consent setting per user is a
later change.

## Capture points

- The SvelteKit server initializes Sentry in `src/instrumentation.server.js`.
- `src/hooks.server.js` adds `Sentry.sentryHandle()` when a DSN is configured
  and captures 5xx errors in `handleError`. SvelteKit 4xx errors and validation
  errors are not captured.
- `src/hooks.client.js` initializes the browser SDK with the tunnel and captures
  unexpected errors with `Sentry.handleErrorWithSentry`.
- `src/worker.js` initializes `@sentry/node` for the worker.
- `src/lib/server/jobs/worker.js` captures every failed job attempt with the
  tags `job_kind`, `job_id`, `queue`, `attempt` and `retry_at`. It also captures
  scheduler tick failures, recovery tick failures and queue loop errors.
- The webapp and the worker flush Sentry for at most two seconds on shutdown.

The tunnel route never captures its own errors. This avoids a loop when Rustrak
is unreachable. The route checks the envelope DSN, limits the body to 1 MiB,
limits requests per IP and forwards with a five-second timeout.

## Source maps

`vite.config.js` configures
`sentrySvelteKit({ telemetry: false, sourcemaps: { upload: false, delete: false } })`.
The build injects debug IDs and keeps the `.map` files. It disables the plugin
telemetry and sends nothing to Sentry.

The `Containerfile` copies the complete build to `/app/sourcemaps/build` and
removes all `.map` files from `/app/build`. `adapter-node` serves `/app/build`,
so browsers cannot download the source maps. The image keeps `@sentry/cli` in
its production dependencies.

## Local development

A local Rustrak instance is optional. Start it with `pitchfork start rustrak`.
The `rustrak` service in `compose.yaml` uses the same image version as the
homelab and stores its data in the `${COMPOSE_PROJECT_NAME}_rustrak` volume.
The bootstrap file `config/rustrak/rustrak.toml` creates the dummy superuser
`alice@example.com` with the password `password123`, the project
`corpus.stephane-klein.info` with id `1` and a fixed `sentry_key`, and the MCP
token from `config/rustrak/mcp-token`.

The `rustrak` daemon in `pitchfork.toml` publishes the service on a Pitchfork
port and exposes it through the Pitchfork proxy. Its `ready_cmd` runs
`scripts/check-rustrak-ready.sh`, which waits for `/health/ready`, enables the
MCP server with `PUT /api/settings/mcp` and sets `scrub_ip_addresses` on the
project.

When Rustrak is ready, the `on_ready` hook runs
`scripts/rustrak-sync-app-env.sh enable`. The script writes
`.pitchfork-rustrak.env` with `PUBLIC_RUSTRAK_DSN`,
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_RUSTRAK_INGEST_URL` and
`PUBLIC_RUSTRAK_ENVIRONMENT=development` using the resolved port. It restarts
the running `webapp`, `worker` and `preview` daemons so they read the file.
Those daemons declare `env_file = [".pitchfork-rustrak.env"]` in
`pitchfork.toml`, and Pitchfork skips a missing file.

When Rustrak stops, the `on_stop` hook removes `.pitchfork-rustrak.env` and
restarts the running application daemons. Without the file, `PUBLIC_RUSTRAK_DSN`
is unset, `Sentry.init` is not called, the tunnel route returns `404` and
nothing is sent to Rustrak. `pnpm test` never loads this file and sends nothing.

`mise run rustrak-info` prints the dashboard URL, the dummy login, the MCP URL
and the token. `pitchfork stop rustrak` keeps the database volume, and
`mise run teardown` removes it.

To test against another Rustrak instance locally, set `PUBLIC_RUSTRAK_DSN` and
optionally `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_RUSTRAK_INGEST_URL` in the local
environment. Without the second variable, the SDK uses the DSN host directly.
