# sklein-bibliography-corpus-indexer Helm chart

Deploys the sklein-bibliography-corpus-indexer service on Kubernetes with a CloudNativePG PostgreSQL cluster
and a RustFS object storage service in the same namespace.

The deployment of this chart is tested on the homelab k3s cluster with
`mise run deploy-helm-test` (see below).

The container image is published on
[GitHub Container Registry](https://github.com/users/stephane-klein/packages/container/package/sklein-bibliography-corpus-indexer):
`ghcr.io/stephane-klein/sklein-bibliography-corpus-indexer`.

## Prerequisites

- **Kubernetes cluster** (tested on k3s 1.36)
- **Helm** 3.8+
- **CloudNativePG operator** 1.28+ with Kubernetes image volume support
- **A default StorageClass** that can provision a ReadWriteOnce volume, or set
  `rustfs.storage.storageClassName`

## Quick start

```bash
$ kubectl create namespace sklein-bibliography-corpus-indexer
$ export SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN="$(openssl rand -hex 32)"
$ helm upgrade --install sklein-bibliography-corpus-indexer oci://ghcr.io/stephane-klein/charts/sklein-bibliography-corpus-indexer \
    --namespace sklein-bibliography-corpus-indexer \
    --set adminToken="$SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN" \
    --set ingress.enabled=true \
    --set ingress.host=sklein-bibliography-corpus-indexer.example.com
```

For production, put the token in an existing Secret and set
`secrets.existingSecret` instead of passing it with `--set`.

## Configuration

See [values.yaml](https://github.com/stephane-klein/sklein-bibliography-corpus-indexer/blob/main/helm/sklein-bibliography-corpus-indexer/values.yaml).

Pass custom values via `--set` or a YAML file:

```bash
$ helm upgrade --install sklein-bibliography-corpus-indexer oci://ghcr.io/stephane-klein/charts/sklein-bibliography-corpus-indexer \
    --namespace sklein-bibliography-corpus-indexer \
    -f my-values.yaml
```

## How to test Helm chart

```sh
$ mise run publish-chart
$ mise run deploy-helm-test
...
$ mise run destroy-helm-test
```

The test deployment reads four secrets from gopass through fnox:
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_TEST_ADMIN_TOKEN`,
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_API_KEY`,
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY` and
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_TEST_MCP_READONLY_POSTGRES_PASSWORD`.
They are declared in `fnox.toml`.

The test deployment enables `seed.enabled`, which loads the development seeds:
the demo account `alice@example.com` / `password123` and a demo MCP token.
Never enable the seed in production.

## How it works

### Job worker

The chart sets `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_WORKER_MODE` on the web
container from `worker.mode`. The default `in-process` runs the PostgreSQL job
queue worker in the web pod. Set `worker.mode` to an empty string to disable
it.

The worker processes four queues: `mail` for emails, `import` for import
stages, `pricing` for pricing refreshes, and `default` for the remaining jobs.
The chart passes the mail and import concurrency with `worker.mailConcurrency`
(default `20`) and `worker.importConcurrency` (default `10`). The pricing and
default queues stay at one loop each.

To run the worker in its own pod, enable the optional worker Deployment:

```yaml
worker:
  deployment:
    enabled: true
    replicas: 1
    resources:
      requests:
        cpu: 50m
        memory: 96Mi
      limits:
        cpu: 500m
        memory: 1.5Gi
```

Use the worker Deployment to import PDF books. The worker draws each page of a
PDF, and a scan of 288 pages needs about 730 MiB. The default memory limit of the
web container is too small for this work.

When `worker.deployment.enabled` is true, the chart renders a separate
`worker` Deployment. It runs `/entrypoint.sh worker` with the same
image and environment as the web container, so the migrations run before the
worker starts. The chart sets the web container worker mode to an empty string
so the web pod does not run a second worker. Worker pods use their own
`app.kubernetes.io/name` label so the web Service and web ReplicaSet do not
select them.

The worker has no HTTP port or probes. Its
`worker.deployment.terminationGracePeriodSeconds` defaults to 45 seconds to let
the worker stop its active jobs. `worker.deployment.nodeSelector`,
`worker.deployment.tolerations` and `worker.deployment.affinity` control its
scheduling. Several workers can run at once by raising
`worker.deployment.replicas`; the PostgreSQL queue claims jobs with
`FOR UPDATE SKIP LOCKED`.

### Prometheus metrics and Grafana dashboard

The application exposes Prometheus metrics at `/-/metrics`. Set
`metrics.enabled` to `true` to add the `prometheus.io/scrape`,
`prometheus.io/port` and `prometheus.io/path` annotations to the application
pod. A Prometheus or VictoriaMetrics agent with a Kubernetes pod discovery job
can then scrape the application.

Set `metrics.grafanaDashboard.enabled` to `true` to create the ConfigMap
`<release>-grafana-dashboard` with the label `grafana_dashboard: "1"`. The
Grafana dashboard sidecar imports this ConfigMap when it watches the release
namespace. Set `metrics.grafanaDashboard.title` and
`metrics.grafanaDashboard.uid` when several deployments share one Grafana. The
title is the dashboard name shown in Grafana. The UID must be unique per
dashboard.

```yaml
metrics:
  enabled: true
  grafanaDashboard:
    enabled: true
    title: "corpus.stephane-klein.info App Metrics"
    uid: "corpus-stephane-klein-info-app-metrics"
```

The dashboard filters metrics by the release namespace.

### Rustrak error tracking

Error tracking is off by default. Set `rustrak.enabled` to `true` to send
errors from the webapp, the browser and the worker to a Rustrak instance.

The chart needs an existing Secret with a Rustrak API token. The token must be
allowed to read, create and update projects and to read client keys. Create the
Secret in the release namespace:

```bash
$ kubectl create secret generic rustrak-api \
    --namespace sklein-bibliography-corpus-indexer \
    --from-literal=token="<rustrak-api-token>"
```

Then configure the chart:

```yaml
rustrak:
  enabled: true
  internalUrl: "http://rustrak.rustrak.svc.cluster.local:8080"
  environment: production
  project:
    name: sklein-bibliography-corpus-indexer.example.com
    slug: sklein-bibliography-corpus-indexer-example-com
    platform: javascript-sveltekit
  tokenSecret:
    name: rustrak-api
    key: token
```

A pre-install and pre-upgrade hook Job runs with the application image. It
finds or creates the Rustrak project, sets `scrub_ip_addresses` to `true`,
writes the DSN to the Secret `<release>-rustrak-dsn` and uploads the source maps
from the image. The webapp and the worker read the DSN from this Secret and
receive `PUBLIC_RUSTRAK_DSN`, `PUBLIC_RUSTRAK_ENVIRONMENT` and
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_RUSTRAK_INGEST_URL`.

The hook fails and blocks the deployment when the Rustrak API is unreachable or
rejects the token. A source map upload failure only logs a warning.

The browser sends errors to the same-origin route `POST /-/sentry-tunnel`. The
route forwards them to `rustrak.internalUrl`. When `rustrak.enabled` is false,
the chart injects no variable, creates no hook and the application works without
Rustrak.

Set `rustrak.project.name` and `rustrak.project.slug` when several releases
share one Rustrak instance. Empty values use the release name and its slug.
See [`docs/agents/error-tracking.md`](../../docs/agents/error-tracking.md) for the
data policy and the local development setup.

### RustFS object storage

The chart deploys RustFS in single-node single-disk mode. It stores the EPUB and
PDF source files and the Markdown pages of the instance. The service stays
private in the namespace: the application reads and writes the objects, and the
browser never reaches RustFS.

- `rustfs.enabled` (default `true`) deploys the service. Set it to `false` to
  keep the application without object storage; the source file routes then
  return `503` and the book pages omit the source file links. Upgrading from a
  0.1.x chart deploys RustFS on the first upgrade; set `rustfs.enabled=false`
  to keep the previous behaviour.
- `rustfs.image.tag` pins the image, default `1.0.7`.
- `rustfs.bucket` names the private bucket, default
  `sklein-bibliography-corpus-sources`.
- `rustfs.pagesBucket` names the private bucket for the instance pages, default
  `sklein-bibliography-corpus-pages`.
- `rustfs.importsBucket` names the private bucket for uploaded import sources
  and the pipeline cache, default `sklein-bibliography-corpus-imports`.
- `rustfs.accessKey` and `rustfs.secretKey` set the credentials. Leave both
  empty to generate them once; the chart reuses the existing Secret on upgrade.
- `rustfs.existingSecret` names an existing Secret in the release namespace
  with `RUSTFS_ACCESS_KEY` and `RUSTFS_SECRET_KEY`. It takes precedence over the
  two values.
- `rustfs.storage.size` sizes the data volume, default `10Gi`.
- `rustfs.storage.storageClassName` selects the StorageClass. Empty uses the
  cluster default.

The PVC carries `helm.sh/resource-policy: keep`, so `helm uninstall` keeps the
source files. Deleting the namespace still deletes the volume.

A post-install/post-upgrade Job runs `node src/ensure-bucket.js` with the
application image. It retries until RustFS answers, then creates the three
buckets if they are missing and uploads `cache/README.md` to the imports bucket.
The application also creates a bucket lazily on the first upload.

The console is not exposed by an Ingress:

```bash
$ kubectl port-forward svc/sklein-bibliography-corpus-indexer-rustfs 9001:9001
```

Read the generated credentials from the Secret:

```bash
$ kubectl get secret sklein-bibliography-corpus-indexer-rustfs \
    -o jsonpath='{.data.RUSTFS_ACCESS_KEY}' | base64 -d
$ kubectl get secret sklein-bibliography-corpus-indexer-rustfs \
    -o jsonpath='{.data.RUSTFS_SECRET_KEY}' | base64 -d
```

Single-node single-disk mode has no redundancy. Back up the bucket with
`rclone sync` through a port-forward to port 9000, or snapshot the PVC. See
[`docs/agents/storage.md`](../../docs/agents/storage.md) for the full
procedure.

The application accepts uploads up to `app.bodySizeLimit` (default `256M`) and
streams them to RustFS. The chart raises the application memory limit to 256Mi
to leave room for the S3 client and its multipart buffers.

### Upload instance pages with rclone

The chart creates a second private bucket for the Markdown pages of the
instance. `rustfs.pagesBucket` names it, default
`sklein-bibliography-corpus-pages`. The application reads the bucket and renders
the pages; the browser never reaches RustFS. When the bucket is empty, the
footer shows no dynamic pages.

The `mc` client is archived upstream. Use [`rclone`](https://rclone.org/) instead.

Forward the S3 API port in one terminal:

```bash
$ kubectl port-forward svc/sklein-bibliography-corpus-indexer-rustfs 9000:9000
```

Read the credentials in another terminal:

```bash
$ export RUSTFS_ACCESS_KEY="$(kubectl get secret sklein-bibliography-corpus-indexer-rustfs -o jsonpath='{.data.RUSTFS_ACCESS_KEY}' | base64 -d)"
$ export RUSTFS_SECRET_KEY="$(kubectl get secret sklein-bibliography-corpus-indexer-rustfs -o jsonpath='{.data.RUSTFS_SECRET_KEY}' | base64 -d)"
```

Configure an `rclone` remote with environment variables:

```bash
$ export RCLONE_CONFIG_RUSTFS_TYPE=s3
$ export RCLONE_CONFIG_RUSTFS_PROVIDER=Other
$ export RCLONE_CONFIG_RUSTFS_ENDPOINT=http://127.0.0.1:9000
$ export RCLONE_CONFIG_RUSTFS_REGION=us-east-1
$ export RCLONE_CONFIG_RUSTFS_ACCESS_KEY_ID="$RUSTFS_ACCESS_KEY"
$ export RCLONE_CONFIG_RUSTFS_SECRET_ACCESS_KEY="$RUSTFS_SECRET_KEY"
$ export RCLONE_CONFIG_RUSTFS_FORCE_PATH_STYLE=true
```

Copy the pages. The key is `<lang>/<slug>.md`. Images live in the folder named
after the Markdown file, for example `fr/about.md` uses `fr/about/`. The footer
navigation lives in `_footer.yaml` at the root of the bucket:

```text
pages/
├── _footer.yaml
├── en/about.md
└── fr/
    ├── about.md
    └── about/
        ├── photo.png
        └── slides.md
```

Each page starts with a frontmatter:

```markdown
---
title: À propos
lang: fr
visibility: public
---

Texte de la page.

![Schéma](photo.png)
```

Reference a local image by its relative file name. The accepted extensions are
`png`, `jpg`, `jpeg`, `webp`, `gif` and `avif`. SVG is not accepted. An `https:`
or `data:` image URL still works.

Set `visibility: authenticated` to reserve the page for signed-in users. An
image follows the visibility of the page or slideshow that references it.

The `_footer.yaml` manifest lists the footer links in display order:

```yaml
items:
  - page:about
  - page:privacy
  - stats
  - mcp
  - opds
  - api-reference
```

Use `page:<slug>` for a page. The built-in keys are `stats`, `mcp`, `opds` and
`api-reference`. Without the manifest, the footer shows the pages sorted by
title, then Statistics, MCP, OPDS and API Reference. An item that is absent from
the manifest does not appear. Page frontmatter no longer uses `footer` or
`order`; older files that still carry them are read normally.

Upload the folder:

```bash
$ rclone sync ./pages rustfs:sklein-bibliography-corpus-pages --dry-run
$ rclone sync ./pages rustfs:sklein-bibliography-corpus-pages
```

`rclone sync` deletes the objects that are absent from `./pages`. Use
`rclone copy` to add or replace pages and images without deleting the others.

The application caches the pages in memory. After an upload, refresh the cache:

```bash
$ curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" \
    "https://<instance-host>/api/v1/admin/pages/cache/refresh"
```

The cache also reloads after 24 hours, or when the process restarts.

### PostgreSQL connection

The chart creates a CNPG `Cluster` resource in the same namespace. The CNPG
operator automatically generates an app secret named `<clusterName>-app`
(default: `sklein-bibliography-corpus-indexer-app`). The chart reads its `uri`
key, which contains the complete connection URL with the namespace and the
URL-encoded credentials, and exposes it as
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL`.

### PostgreSQL search extensions

The cluster runs the CloudNativePG operand image with the ParadeDB extension
image mounted through `spec.postgresql.extensions`. `shared_preload_libraries`
includes `pg_search` and `pg_stat_statements`. The application role is a
superuser, so the migration can create the untrusted `pg_search` extension and
its `pgvector` dependency. The BM25 index is created by the application
migration; PostgreSQL maintains it automatically on every write. The `00021`
migration creates `pg_stat_statements` when the library is preloaded; the local
ParadeDB image does not preload it, so the local migrate skips it.

The `cnpg.extensions` values pin the pgvector and pg_search extension images.
Keep them aligned with `paradedb/paradedb` used in development. ParadeDB
Community does not replicate its index physically, so keep `cnpg.instances` at
`1`.

### PostgreSQL tuning

The default cluster has 2–4 GiB of memory and an 8 GiB volume. The volume covers
the corpus database (about 1.5 GiB, including the 741 MiB HNSW index), the
temporary copy needed by the unlogged conversion, and the WAL, which stays small
once the corpus is unlogged. A CloudNativePG volume cannot shrink, so raise
`cnpg.storage.size` before importing a larger corpus.

`cnpg.resources` and `cnpg.postgresql.parameters` are sized together. Keep
`shared_buffers` at about 25% of the memory limit and `effective_cache_size`
aligned with the rest of the memory. `random_page_cost` and
`effective_io_concurrency` assume an SSD-backed volume. `wal_compression` is off
and `checkpoint_timeout` is 30 minutes because the remaining WAL is small. The
parameters take effect on the next reconciliation; increasing the storage
requires a storage class that supports volume expansion.

### Unlogged corpus

`hierarchical_content_nodes`, `content_chunks` and `query_embedding_cache` are
unlogged (ADR 004): a crash truncates them, and `import-books` or
`import-single-documents` rebuilds them from `contents/` and the embedding
sidecars, including the HNSW and BM25 indexes. Users, API tokens, sessions and
the MCP audit log stay logged. The application connects with
`synchronous_commit=off`, so a crash loses the last commits but not the integrity
of the cluster; `fsync` and `full_page_writes` stay on.

After a crashed pod or node, run the import again before serving the corpus. The
logical `dump-prod-db` and `sync-prod-db` tasks still carry the data.

### Embeddings

The embedding endpoint uses Voyage by default. Configure it with:

- `embedding.provider` (default `voyage`; set `openai` for the OpenAI-compatible client)
- `embedding.model` (default `voyage-4`)
- `embedding.queryModel` (default `voyage-4-lite`)
- `embedding.dimension` (default `1024`)
- `embedding.baseUrl` (optional)
- `embedding.apiKey` (only when `secrets.existingSecret` is not set)

When `secrets.existingSecret` is set, the Secret must also expose
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_EMBEDDING_API_KEY`.

### LLM calls

Import model calls use OpenRouter with `tencent/hy4-flash` by default.
Configure them with:

- `llm.provider` (default `openrouter`; `openrouter` or `mistral`)
- `llm.model` (default `tencent/hy4-flash` for OpenRouter and `mistral-5-nano` for Mistral; `tencent/hy4.1-flash` is the OpenRouter fallback)
- `llm.reasoningEffort` (default empty, which uses the model default; `low`, `high` or `max` for `mistral-5-nano`)
- `llm.baseUrl` (optional; the defaults are `https://openrouter.ai/api/v1` and `https://api.mistral.ai`)
- `llm.apiKey` (only when `secrets.existingSecret` is not set)

When `secrets.existingSecret` is set, the Secret must also expose
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY`.

### MCP read-only server

The `/mcp/readonly/` endpoint uses a dedicated PostgreSQL role. During
`migrate`, the application creates the role and grants `SELECT` on
`hierarchical_content_nodes` and `content_chunks`. The chart makes the
application role a superuser, so it can create the reader role.

Configure it with:

- `mcp.readerRole` (default `sklein_bibliography_mcp_reader`)
- `mcp.readerPassword` (only when `secrets.existingSecret` is not set)

When `secrets.existingSecret` is set, the Secret must expose
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_MCP_READONLY_POSTGRES_PASSWORD`. Leave
the password unset to keep the MCP endpoint disabled; the application and the
rest of the API keep working.

The access log page is `/mcp/log/`. It shows only the signed-in user's calls.

MCP sessions are held in memory. Keep `app.replicaCount` at 1 unless a shared
session store or sticky sessions are added.

### OpenID Connect (OIDC)

The application can authenticate users via OpenID Connect. The implementation
is currently specific to **Authelia** (endpoint paths are hardcoded to
Authelia's convention).

`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ORIGIN` (required for the OIDC
callback URL) is automatically derived from `ingress.host` when ingress is
enabled. Set `origin` explicitly to override.

This variable only feeds the OIDC callback URL. SvelteKit derives the origin
used for CSRF checks from the `Host` header, with `https` as the default
protocol. The application returns `Referrer-Policy: same-origin`, so browsers
keep the `Origin` header on form POSTs. A `no-referrer` policy makes them send
`Origin: null`, which SvelteKit rejects with "Cross-site POST form submissions
are forbidden".

Enable OIDC with:

```bash
$ helm upgrade --install sklein-bibliography-corpus-indexer oci://ghcr.io/stephane-klein/charts/sklein-bibliography-corpus-indexer \
    --namespace sklein-bibliography-corpus-indexer \
    --set ingress.enabled=true \
    --set ingress.host=sklein-bibliography-corpus-indexer.example.com \
    --set adminToken="$(openssl rand -hex 32)" \
    --set oidc.enabled=true \
    --set oidc.issuer=https://auth.example.com \
    --set oidc.clientId=sklein-bibliography-corpus-indexer \
    --set oidc.clientSecret=...
```

### Public signup

Public signup is closed by default: `/signup` shows a message and the "Create
account" links are hidden. When signup is closed, create accounts with the admin
API (`PUT /api/v1/admin/users`) or the `pnpm add-user` CLI.

Existing deployments that relied on public signup must set
`signup.enabled=true` after upgrading.

Open signup with:

```bash
$ helm upgrade --install sklein-bibliography-corpus-indexer oci://ghcr.io/stephane-klein/charts/sklein-bibliography-corpus-indexer \
    --namespace sklein-bibliography-corpus-indexer \
    --set signup.enabled=true
```

### Sign-in code

When enabled, the sign-in email also contains a 6-digit code. The user can
click the magic link or type the code. The code helps when the email is opened
on another device, and when a mail scanner opens the magic link first.

The code expires after 10 minutes. After 5 wrong attempts, the code is
invalidated. The login throttle also counts wrong codes.

Open it with:

```bash
$ helm upgrade --install sklein-bibliography-corpus-indexer oci://ghcr.io/stephane-klein/charts/sklein-bibliography-corpus-indexer \
    --namespace sklein-bibliography-corpus-indexer \
    --set loginCode.enabled=true
```

The `loginCode.enabled` value defaults to `false`.

### Invitations

The invitation page is off by default. Set `invitations.enabled=true` to expose `/invitations` and to accept invitation links. The page appears only for users whose `invitation_quota` is not `0`.

Open it with:

```bash
$ helm upgrade --install sklein-bibliography-corpus-indexer oci://ghcr.io/stephane-klein/charts/sklein-bibliography-corpus-indexer \
    --namespace sklein-bibliography-corpus-indexer \
    --set invitations.enabled=true
```

The `invitations.enabled` value defaults to `false`. Change a user's invitation rights with `PATCH /api/v1/admin/users/{id}` or with `pnpm set-invitation-quota --email=... --quota=unlimited`.

### Invitation moderation

Set `invitationsModeration.enabled=true` to make new invitations wait for an administrator. The admin opens `/admin/invitations`; the account needs `users.is_admin = true`. Set it with `PATCH /api/v1/admin/users/{id}`, with `pnpm add-user --admin`, or with the demo seed.

An invitation created by an administrator does not wait for approval. Its link works immediately, and the invitation email is sent at once when the creator asked for it.

`invitationsModeration.adminEmail` receives an email when an invitation enters the queue. The approval sends the invitation email when requested and notifies the creator. The same address must name an active administrator account: it becomes the owner of documents imported with the shared admin token. Set it even when invitation moderation is disabled.

```bash
$ helm upgrade --install sklein-bibliography-corpus-indexer oci://ghcr.io/stephane-klein/charts/sklein-bibliography-corpus-indexer \
    --namespace sklein-bibliography-corpus-indexer \
    --set invitations.enabled=true \
    --set invitationsModeration.enabled=true \
    --set invitationsModeration.adminEmail=admin@example.com
```

The `invitationsModeration.enabled` value defaults to `false`, and the email address is empty.

### Consent collection

Consent collection is off by default. Set `consent.enabled=true` and provide the
YAML either inline with `consent.config` or through a ConfigMap named by
`consent.existingConfigMap`. The ConfigMap must expose a key named
`consent.yaml`.

The chart mounts the file at
`/etc/sklein-bibliography-corpus-indexer/consent.yaml` and sets
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_CONSENT_CONFIG`. The application
synchronizes the file into PostgreSQL on the first boot. After that, apply a
change with `pnpm consent:sync`, because the mounted file is ignored when the
database already has a configuration.

```bash
$ helm upgrade --install sklein-bibliography-corpus-indexer oci://ghcr.io/stephane-klein/charts/sklein-bibliography-corpus-indexer \
    --namespace sklein-bibliography-corpus-indexer \
    --set consent.enabled=true \
    --set-file consent.config=config/consent.example.yaml
```

### Tech info popup

The popup at the bottom of the page shows the build date and the Git commit
behind the running image. `app.repoUrl` sets the base URL of the source
repository, and the popup appends `/commit/<git hash>` to it. The default is
`https://github.com/stephane-klein/sklein-bibliography-corpus-indexer`. Set the
value without a trailing slash.

SvelteKit reads this public variable at runtime and sends it to the browser, so
changing `app.repoUrl` needs only a new pod, not a new image. The other build
values (`PUBLIC_GIT_HASH`, `PUBLIC_GIT_BRANCH`, `PUBLIC_GIT_DATE` and
`PUBLIC_BUILD_STAMP`) come from the container image.

### Security contact

`/.well-known/security.txt` publishes a security contact according to RFC 9116.
Set `securityContact` to a URI such as `mailto:security@example.com`. When the
value is empty, the application uses `mailto:contact@stephane-klein.info`.

### Statistics launch milestone

Set `publicLaunchDate` to an ISO date (`YYYY-MM-DD`) to show a public launch
milestone on `/stats`. The page shows the date in the first section and a
dashed vertical rule on the daily charts. Leave it empty to hide the milestone;
an invalid date is ignored and logged.

### Data retention

`helm uninstall` deletes the CNPG `Cluster` and its PVCs. It keeps the RustFS
PVC because it carries `helm.sh/resource-policy: keep`. Deleting the namespace
removes both. The chart does not configure backups: take a dump or a volume
snapshot before uninstalling the release, and back up the RustFS bucket with
`rclone sync` or a PVC snapshot.

## Managing users (idempotent GitOps)

After deploying the chart, provision or reconcile the set of users idempotently
through the admin API. This is the GitOps pattern: a configuration file declares
the desired users, and a runner applies it — create/update/delete in one atomic
`PUT /api/v1/admin/users/sync`, re-applicable without error and with a stable
final state.

**Prerequisite** — the admin API must be enabled: set `adminToken` at install
time (at least 32 characters), or use an existing secret exposing the
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN` key (`secrets.existingSecret`).

Sync users against the deployed application:

```bash
$ curl -s -X PUT -H "Authorization: Bearer ${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN}" \
    -H "Content-Type: application/json" \
    --data @api-payloads-examples/users-sync.json \
    https://sklein-bibliography-corpus-indexer.example.com/api/v1/admin/users/sync | jq
```

A ready-to-use payload lives in
[`api-payloads-examples/users-sync.json`](../../api-payloads-examples/users-sync.json)
at the repository root.

### Managing API tokens in the same payload

Each `upsert` item accepts an optional `tokens` object. Tokens are identified by
`(user_id, name)`, so the name is the stable key across environments.

```json
{
  "upsert": [
    {
      "email": "alice@example.com",
      "display_name": "Alice Admin",
      "tokens": {
        "upsert": [
          {
            "name": "mcp-readonly",
            "token": "REPLACE_ME_ALICE_MCP_TOKEN_32_CHARS_MIN",
            "expires_at": "2027-06-01T00:00:00Z"
          },
          { "name": "ci-deploy", "expires_at": null }
        ],
        "delete": ["old-token"]
      }
    }
  ]
}
```

The two token declarations behave differently:

- `{ "name": "...", "token": "..." }` sets an exact value. Re-applying the same
  value is a no-op. This is the mode to use when the token comes from a secret
  manager.
- `{ "name": "..." }` creates the token with a generated value when it does not
  exist. An existing token keeps its value. The generated value is returned once
  in `data.raw_tokens`; store it immediately.

`expires_at` is an absolute ISO 8601 date. `null` means the token never expires.
Omitting the field keeps the current expiration, which keeps the payload
idempotent. `tokens.delete` removes the listed names; deleting an unknown name
is a no-op.

To rotate a token, change its `token` value in the source secret and re-apply the
payload. The sync replaces the stored hash. A token generated by the server has
no readable value, so rotate it by deleting it in one sync and creating it again
in a later sync, or by starting to supply an explicit value.

Never apply the example payload as-is in production: replace the placeholder
token values and inject them from your secret manager.

The endpoint stores only the SHA-256 hash. A value supplied in `token` is never
echoed in the response. Values generated by the server appear only in
`data.raw_tokens`, and only on the request that created them.

### Declaring roles and invitation lineage

Each `upsert` item accepts `is_admin`, `is_active`, `invitation_quota` and `invited_by_email`.

```json
{
  "upsert": [
    {
      "email": "alice@example.com",
      "display_name": "Alice Admin",
      "is_admin": true,
      "invitation_quota": -1
    },
    {
      "email": "jean@example.com",
      "display_name": "Jean Dupond",
      "invited_by_email": "alice@example.com"
    }
  ]
}
```

An omitted role field keeps the stored value on update and takes the column default on insert. Declare `false` or `0` explicitly to remove a right.

`invited_by_email` must name an existing user or another item of the same payload. The sync records an already-accepted invitation, so the link appears in the private invitation tree. The lineage is written once: re-applying the same value is a no-op, and a different inviter returns `409`. A cycle, a self-invitation and an inviter deleted in the same batch return `422`.

The response reports `lineages: { created, unchanged }` next to `created`, `updated` and `deleted`.

Filter the response before logging it in CI:

```bash
$ curl -s -X PUT -H "Authorization: Bearer ${SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN}" \
    -H "Content-Type: application/json" \
    --data @api-payloads-examples/users-sync.json \
    https://sklein-bibliography-corpus-indexer.example.com/api/v1/admin/users/sync \
    | jq '{users: (.data.created + .data.updated), tokens: .data.tokens, raw_tokens: .data.raw_tokens}'
```
