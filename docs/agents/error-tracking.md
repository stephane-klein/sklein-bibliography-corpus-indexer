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

Without `PUBLIC_RUSTRAK_DSN`, no `Sentry.init` runs and the tunnel route returns
`404`. `pnpm dev` and `pnpm test` send nothing.

To test against a Rustrak instance locally, set `PUBLIC_RUSTRAK_DSN` and
optionally `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_RUSTRAK_INGEST_URL` in the local
environment. Without the second variable, the SDK uses the DSN host directly.
