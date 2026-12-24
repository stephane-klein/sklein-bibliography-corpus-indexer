# Import pipeline in PostgreSQL and RustFS

## Context

Importing an EPUB or PDF book is a long task with several stages: metadata and
raw table of contents extraction, optional LLM review of the TOC, Markdown
splitting and image extraction, optional Markdown cleanup, chunking, embeddings
and indexing. A browser upload or CLI command cannot wait for the whole
pipeline, and a crash in the middle must not lose completed work or pay for the
same provider call twice.

The application already has a PostgreSQL job queue with retries and a private
RustFS object storage. Remote function activation and the cost ledger are in
place from the previous iterations.

## Decision

- The import pipeline runs as jobs in the existing PostgreSQL `jobs` table.
  Each executed stage is one `import.stage` job with payload
  `{ importId, stage }`. The `imports` table records the uploaded source, the
  root identity and the import state. The `import_stages` table has the seven
  fixed rows per import, created with the import.
- SQL functions in `sqls/functions.sql` own the multi-statement transitions:
  create the import and its stages, start a stage, complete a stage and enqueue
  the next job in the same transaction, and fail a stage. The job queue remains
  the only execution queue.
- Every stage stores its artifacts in the private imports bucket under
  `cache/<source-sha256-hex>/<stage>/<cache-hash>/`. The cache key hashes the
  source content, the stage, the options that affect the stage and the code
  version. LLM responses use
  `cache/llm/<provider>-<model>/<prompt-version>/<request-hash>.json`.
  Completed stages are reused on retry, rerun or pause resume.
- The readers of `epub-to-markdown` are ported into the application instead of
  calling an external subprocess or publishing a server package. The CLI
  remains the driver: it streams files and calls the admin REST API.
- An import can stop before a chosen stage (`pause`), stop a running stage at
  its next safe checkpoint (`pause now`), resume and rerun from any stage. A
  readable title slug conflict stops after the metadata stage in
  `waiting_confirmation` until the admin confirms it.
- The owner of an uploaded import is the configured admin account of the admin
  token. The imports bucket and all admin import endpoints remain reserved to
  administrators for this first iteration.

## Consequences

- Completed stages survive worker crashes, timeouts, pauses and reruns without
  redoing paid calls.
- Failed imports stay visible with their stage errors; retrying a job or
  rerunning from a stage uses the same cache.
- The stage order and state machine live in SQL constraints and functions, so
  an illegal transition is rejected by PostgreSQL.
- The imports bucket needs backup like the other RustFS buckets. The cache and
  import history are kept when an imported book is deleted later.
