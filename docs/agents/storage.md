# Object storage (RustFS)

The EPUB and PDF source files of the books are stored in a private
S3-compatible bucket. RustFS serves the bucket. The application reads and writes
the objects; the browser downloads them through an authenticated route.

See [ADR 006](../decisions/2026-12_006-rustfs-object-storage.md) for the
rationale.

## Bucket and key layout

- Bucket: `sklein-bibliography-corpus-sources` by default.
- Key: `books/<book-slug>/<file-name>`.
- One object per file. A book can have an EPUB, a PDF, or both.
- The bucket is private. Do not set an anonymous download policy.
- The SHA-256 and the byte size are stored in `content_node_source_files`.

The instance pages, slideshows and their images use a second private bucket,
`sklein-bibliography-corpus-pages` by default. The application reads the
content, renders the Markdown and streams the images; the browser never reaches
RustFS. The chart README shows how to upload the content with `rclone`. See
[Upload instance pages with rclone](../../helm/sklein-bibliography-corpus-indexer/README.md#upload-instance-pages-with-rclone).

Imported source files and pipeline work files use a third private bucket,
`sklein-bibliography-corpus-imports` by default. `src/ensure-bucket.js` creates
the bucket and uploads [`cache/README.md`](../../cache/README.md) to
`cache/README.md` at startup. The file describes the bucket layout and cache
invalidation rules.

## Local development

The `rustfs` service is declared in `compose.yaml`:

- image `rustfs/rustfs:1.0.7`;
- S3 API on loopback port `$PORT0` (expected `9000`, bumped when occupied);
- console on loopback port `$PORT1` (expected `9001`, bumped with `$PORT0`);
- named volume `${COMPOSE_PROJECT_NAME}_rustfs`;
- health check on `/health/ready`;
- logs on stdout.

Pitchfork starts the service, waits for the health endpoint, then runs
`src/ensure-bucket.js` as a oneshot. The webapp depends on both.

Pitchfork exposes the RustFS console through its private reverse proxy on the
daemon's `rustfs` hostname, at `/rustfs/console/`. For example:
`https://rustfs.pipeline-import-books.<project>.<tld>/rustfs/console/`.
The S3 API stays on loopback and is never exposed by the proxy. Run
`pitchfork proxy status` to see the exact hostname, or
`mise run rustfs-console-url` which prints the proxy console URL, login and
password for the current worktree and falls back to the loopback console URL.
The console credentials are the development access key and secret in
`compose.yaml`.

Signing in to the proxy console requires Pitchfork 2.41.0 or later, which
supports `proxy_host_header = "routed"` on the daemon. Pitchfork 2.39.0 ignores
the option and forwards its local Host header, so its sign-in request fails
with `SignatureDoesNotMatch`. Use the loopback console URL on 2.39.0.

The migration `sqls/migrations/00025_content_node_source_files.sql` creates the
table. Pitchfork runs `migrate` before the webapp; run `mise run migrate` when
you start the webapp another way.

```bash
# Start the full development stack.
$ pitchfork start

# Print the console URL and credentials (proxy URL when available, else loopback).
$ mise run rustfs-console-url

# Browse the local RustFS buckets with STU (arrow-key navigation).
$ mise run s3-tui-rustfs

# List the stable Pitchfork hostnames and their state.
$ pitchfork proxy status

# Create the bucket by hand when RustFS already runs.
$ mise run ensure-bucket

# Check the connection with a small object.
$ mise run test-rustfs

# Import the books and upload their source files.
$ sklein-bibliography-corpus-indexer import-books contents/books
```

`scripts/load_rustfs_variables.sh` reads the mapped port from the running
container and exports the `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_*` variables.
`mise.toml` sources it on every shell entry. When the container is stopped, the
variables are unset and the application reports the storage as not configured.

`scripts/check-rustfs-ready.sh` resolves the port and calls `/health/ready`. It
is the Pitchfork `ready_cmd`.

## Configuration

| Variable                                               | Meaning                           | Default     |
| ------------------------------------------------------ | --------------------------------- | ----------- |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT`       | S3 API base URL                   | none        |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_REGION`         | S3 region                         | `us-east-1` |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_BUCKET`         | private bucket name               | none        |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET`   | private bucket for instance pages | none        |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_IMPORTS_BUCKET` | private bucket for imports        | none        |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ACCESS_KEY`     | access key                        | none        |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_SECRET_KEY`     | secret key                        | none        |

The S3 client uses `forcePathStyle: true` because RustFS only serves path-style
requests by default. It sends checksum headers only when an operation requires
them (`requestChecksumCalculation: "WHEN_REQUIRED"`), which keeps the client
compatible with the RustFS checksum support.

When the configuration is missing, the application starts normally. The source
file routes return `503`, and the book pages render without source file links.

## Application routes

- `PUT /api/v1/admin/hierarchical-content-nodes/<slug>/source-files/<file-name>`
  streams an upload. It requires the admin bearer token, `Content-Length` and
  `X-Content-SHA256` (`sha256:<hex>`). It only accepts a root book node.
- `GET /documents/<nanoid>/source-files/<id>/` streams a download. It requires a
  signed-in user or an API token. The response uses `Content-Disposition:
attachment`.
- `GET /documents/<nanoid>/source-files/<id>/view/` is the PDF reader page. It
  embeds the file through the same route with `?inline=1`, which switches the
  disposition to `inline`. An EPUB returns 404: browsers cannot display that
  format natively, and the book page offers only the download action for EPUB.

Uploads are idempotent: when the stored row already has the same checksum and
the object exists, the route returns `uploaded: false` without writing.

The maximum size is 256 MiB per file. It is aligned with `BODY_SIZE_LIMIT` and
with the application memory limit.

The instance content also has a media route. `GET /media/<lang>/<slug>/<file>`
serves an image from the pages bucket after the same access check as the page
or slideshow that references it. See [Instance content](pages.md#images).

Imported book images live in the imports bucket under
`books/<root_slug>/markdown/images/`. The authenticated route
`GET /documents/<nanoid>/images/<path>` streams one image after checking the
signed-in user and the running node's root book. Document Markdown rendering
rewrites local `images/...` links to this route.

## Helm

The chart adds:

- `templates/rustfs-secret.yaml` — Secret `<release>-rustfs`, or an existing
  Secret named by `rustfs.existingSecret`;
- `templates/rustfs-pvc.yaml` — PVC `<release>-rustfs-data`, kept on uninstall;
- `templates/rustfs-deployment.yaml` — one replica, `Recreate`, user 10001,
  read-only root filesystem, probes on `/health/ready`;
- `templates/rustfs-service.yaml` — ClusterIP, ports 9000 and 9001;
- `templates/rustfs-bucket-job.yaml` — post-install/post-upgrade Job that runs
  `node src/ensure-bucket.js` with the application image. It creates the source
  bucket, the pages bucket and the imports bucket, then uploads
  `cache/README.md` into the imports bucket.

The application Deployment receives the `S3_*` variables. The access key and the
secret come from the RustFS Secret through `secretKeyRef`.

The console is not exposed by an Ingress:

```bash
$ kubectl port-forward svc/<release>-rustfs 9001:9001
```

Read the credentials from the Secret:

```bash
$ kubectl get secret <release>-rustfs -o jsonpath='{.data.RUSTFS_ACCESS_KEY}' | base64 -d
$ kubectl get secret <release>-rustfs -o jsonpath='{.data.RUSTFS_SECRET_KEY}' | base64 -d
```

## Backup

Single-node single-disk mode has no redundancy. Back up the buckets after a
large import and before an upgrade.

The MinIO `mc` client is archived upstream. Use [`rclone`](https://rclone.org/) instead.

```bash
$ kubectl port-forward svc/<release>-rustfs 9000:9000
$ export RCLONE_CONFIG_RUSTFS_TYPE=s3
$ export RCLONE_CONFIG_RUSTFS_PROVIDER=Other
$ export RCLONE_CONFIG_RUSTFS_ENDPOINT=http://127.0.0.1:9000
$ export RCLONE_CONFIG_RUSTFS_REGION=us-east-1
$ export RCLONE_CONFIG_RUSTFS_ACCESS_KEY_ID="$ACCESS_KEY"
$ export RCLONE_CONFIG_RUSTFS_SECRET_ACCESS_KEY="$SECRET_KEY"
$ export RCLONE_CONFIG_RUSTFS_FORCE_PATH_STYLE=true
$ rclone sync rustfs:sklein-bibliography-corpus-sources ./rustfs-backup/sources
$ rclone sync rustfs:sklein-bibliography-corpus-pages ./rustfs-backup/pages
$ rclone sync rustfs:sklein-bibliography-corpus-imports ./rustfs-backup/imports
```

`rclone sync` deletes objects that are absent from the source; this is the
mirror behaviour. Restore with the same command in the other direction. A volume
snapshot of the PVC is also valid; keep it on a different disk.

`helm uninstall` keeps the PVC because of `helm.sh/resource-policy: keep`.
Deleting the namespace deletes it, and so does `mise run destroy-helm-test` in
the test environment.

## Troubleshooting

- **`503 Object storage is not configured`** — check the six `S3_*` variables.
  In development, start the RustFS container and reload the shell.
- **`NoSuchBucket`** — run `mise run ensure-bucket` locally, or check the
  `rustfs-init` Job in Kubernetes.
- **`SignatureDoesNotMatch`** — the application credentials differ from the
  RustFS Secret. In development, the values are duplicated in `compose.yaml`
  and `scripts/load_rustfs_variables.sh`; keep them aligned.
- **`413 Payload Too Large`** — raise `BODY_SIZE_LIMIT` and
  `MAX_SOURCE_FILE_BYTES` together.
- **`X-Content-SHA256 must use the sha256:<hex> format`** — the CLI sends the
  hash; a manual `curl` upload must send it too.
- **Downloads fail with 503 while the rest of the site works** — RustFS is down
  or the Service has no ready pod. Check
  `kubectl get pods -l app.kubernetes.io/name=rustfs` and the pod logs.
- **Logs are missing in `podman logs`** — the image writes to `/logs` by
  default. The compose service sets `RUSTFS_OBS_LOG_DIRECTORY=""` and
  `RUSTFS_OBS_LOG_STDOUT_ENABLED=true`; keep both.

## Data model

`content_node_source_files` is logged and has no foreign key:

```sql
id, node_slug, object_key, file_name, content_type, byte_size, sha256,
created_at, updated_at
UNIQUE (node_slug, file_name)
```

`node_slug` is the root book slug. A re-import recreates the same slug, so the
row keeps pointing at the right book. The table accepts several files per book.
The `index` import stage copies the uploaded source from the imports bucket to
`books/<root_slug>/<file-name>` and upserts the row in the same transaction as
the content nodes and chunks. Deleting an imported book removes the `books/<root_slug>/`
folder from the imports bucket and the source copies from the sources bucket,
then deletes the source rows in PostgreSQL. The original uploaded object stays
in the imports bucket as part of the import history. A slug rename leaves an
orphan row; the object is archival, so it is not deleted automatically.
