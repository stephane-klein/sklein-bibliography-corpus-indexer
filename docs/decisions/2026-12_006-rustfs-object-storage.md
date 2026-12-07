---
status: accepted
date: 2026-12-07
decision-makers: Stéphane Klein
ai-assistants: DeepSeek V4.1 Flash (OpenCode Go)
---

# ADR 006 — Store book source files in RustFS object storage

## Context and Problem Statement

Each imported book has a source EPUB or PDF file next to its `config.yaml` and
its Markdown tree. The application needs to offer the original file, not only
the Markdown rendering: a reader wants the edition he actually read, and a later
RAG client may need the page layout that Markdown loses.

Three constraints shape the decision:

- Binary book files are large. Keeping them only in the corpus Git repository
  grows every clone and every history rewrite.
- The corpus tables are unlogged (ADR 004). A crash truncates them, and a
  re-import rebuilds them from `contents/`. A link to an object that no longer
  exists in `contents/` cannot be rebuilt that way.
- The deployment is a personal homelab. It must stay simple to operate and easy
  to back up.

The application already runs on Kubernetes with a chart that inlines a
CloudNativePG cluster. The object storage should follow the same pattern.

## Decision Drivers

- Keep the Markdown corpus in Git, and move the binary originals out of the
  critical path.
- Serve the original file from the book page, through the existing
  authentication.
- Keep the storage private; do not expose an S3 endpoint to the Internet.
- Survive a PostgreSQL crash without losing the link between a book and its
  objects.
- Support several files for one book (for example EPUB and PDF).
- Stay operable by one person: one pod, one disk, a clear backup command.

## Considered Options

### A. RustFS, private bucket, application proxy

Deploy RustFS in single-node single-disk mode in development and in the chart.
Store one object per file under `books/<slug>/<file-name>`. The application
streams uploads and downloads; the browser never reaches RustFS. Record the file
metadata in a logged `content_node_source_files` table keyed by the root book
slug.

### B. Columns on `hierarchical_content_nodes`

Add `source_file_key`, `source_file_name`, `source_file_sha256`, and similar
columns to the root node row.

### C. A JSONB list in the node `metadata`

Store the source files in the existing `metadata` JSONB column.

### D. Presigned URLs from a public RustFS endpoint

Expose RustFS through an Ingress and redirect the browser to a presigned URL.

## Decision Outcome

Chosen option: **A**.

RustFS 1.0.7 runs with one replica and one data volume. The bucket
`sklein-bibliography-corpus-sources` is private. The application is the only S3
client. It uses the AWS S3 SDK with path-style addressing, and it creates the
bucket when it is missing.

The file metadata lives in `content_node_source_files`:

- one row per file, so a book can have an EPUB, a PDF, and later another
  edition;
- `node_slug` is the stable root slug, with no foreign key because the parent
  table is unlogged;
- the table is logged, so the link survives a crash and a re-import;
- the SHA-256 and the byte size are stored, which makes re-imports idempotent.

The source binaries stay in the corpus repository for now. Removing them is a
later step, once the bucket is backed up and the import path is trusted.

The chart deploys RustFS in the same namespace:

- a Deployment with `Recreate`, because the volume is ReadWriteOnce;
- a PVC annotated `helm.sh/resource-policy: keep`;
- a ClusterIP Service for the S3 API and the console;
- a post-install/post-upgrade Job that creates the bucket with the application
  image;
- no Ingress. The console is reached with `kubectl port-forward`.

## Consequences

- Good, because the originals are served from the book page without exposing
  the storage.
- Good, because a book can have several source files.
- Good, because the link survives a crash: the table is logged and keyed by the
  stable slug.
- Good, because the chart stays self-contained: no extra Helm dependency.
- Good, because the bucket is private and the credentials never reach the
  browser.
- Bad, because RustFS in single-node single-disk mode has no redundancy. The
  volume must be backed up; losing it loses the originals.
- Bad, because the table has no foreign key. A slug rename or a book deletion
  leaves orphan rows; the objects are archival, so this is intentional, but a
  cleanup command may be needed later.
- Bad, because the application now carries the S3 SDK and streams larger
  requests. The image accepts up to 256 MiB per upload and the chart raises the
  application memory limit to 256 MiB.
- Neutral, because the corpus repository still carries the binaries for now, so
  a re-import can restore them if the bucket is lost.

## Pros and Cons of the Options

### A. RustFS, private bucket, application proxy

- Good, because it supports several files per book and a stable file id.
- Good, because the durable link is independent from the unlogged corpus.
- Bad, because it adds a service, a volume and a backup procedure.

### B. Columns on `hierarchical_content_nodes`

- Good, because the page needs no join.
- Bad, because a book with an EPUB and a PDF needs an array or a second table.
- Bad, because the columns live in an unlogged table and disappear on a crash.
- Bad, because the import rewrites the node row and must be taught to preserve
  the file fields.

### C. A JSONB list in `metadata`

- Good, because it needs no migration.
- Bad, because the import overwrites `metadata` on every run, so the file list
  would be lost unless the import preserves it.
- Bad, because JSONB gives no `UNIQUE`, no size check and no stable file id.

### D. Presigned URLs from a public RustFS endpoint

- Good, because the application does not stream the bytes.
- Bad, because it exposes the storage to the Internet and adds an Ingress,
  TLS and a second authentication surface.
- Bad, because the local and production URL differ, which complicates the CLI
  and the browser links.

## More Information

- [`docs/agents/storage.md`](../agents/storage.md) — local setup, Helm
  configuration, backup and troubleshooting.
- [RustFS documentation](https://docs.rustfs.com/) — installation, container
  and Helm chart.
- [RustFS S3 compatibility matrix](https://docs.rustfs.com/en/reference/s3-compatibility) —
  the tested operations.
- [AWS SDK for JavaScript v3 — S3 client](https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/s3/) —
  `forcePathStyle`, checksums and multipart uploads.
- `sqls/migrations/00025_content_node_source_files.sql` — the logged table.
- `helm/sklein-bibliography-corpus-indexer/templates/rustfs-*.yaml` — the
  Deployment, PVC, Service, Secret and bucket Job.
