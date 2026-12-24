# Generic job batches and parallel import stages

## Context

The import pipeline runs one `import.stage` job per stage. Inside
`markdown_clean` and `embeddings`, the handler calls the LLM or embedding
provider for every batch one after another. A single import therefore uses one
worker slot at a time, even when the queue has ten import loops and several
worker pods run. A large book waits for dozens of sequential provider calls.

The queue already has persistent jobs, retries, heartbeats, multiple queues and
`FOR UPDATE SKIP LOCKED` claims. The `import_tasks` table already records one
row per file or provider batch for the admin page. The missing piece is a
generic way to run independent jobs, wait for all of them, and enqueue one
finalizer without a second state machine in each application.

## Decision

### Add a generic job batch above `jobs`

- The `job_batches` table stores one batch: `batch_key` (optional unique
  idempotence key), child job `kind`, state, the finalizer kind, queue and
  payload, the finalizer job id, a result summary and an error.
- `jobs.batch_id` links each child job to its batch. Child jobs are the batch
  items: `complete_job`, `fail_job`, `requeue_expired_jobs` and `stop_job`
  already own their state and result.
- `enqueue_job_batch` inserts the batch and all child jobs in one transaction.
  It returns the existing batch for a repeated non-null `batch_key`.
- A terminal child calls `advance_job_batch` under a row lock on the batch. When
  no child is `pending` or `running`, it inserts exactly one finalizer job and
  moves the batch to `finalizing`. With `cancel_pending_on_failure = true`, the
  first terminal failure marks pending siblings `failed` with a cancellation
  message and lets running siblings finish.
- The batch becomes `succeeded` or `failed` when its finalizer job succeeds or
  fails for good. `cancel_job_batch` stops pending children, marks the batch
  `cancelled` and never enqueues the finalizer.
- `get_job_batch` returns the batch with its child jobs for handlers and tests.
  An empty child list enqueues the finalizer immediately.

The queue keeps the rule that a job payload carries its import id when it
belongs to one. Active import jobs are found through
`jobs.payload->>'importId'`, so pause, rerun and delete guards cover stage jobs,
batch children and finalizers.

### Use one batch per parallel import stage

- `markdown_clean` keeps one job per Markdown file. The stage job computes the
  deterministic file and LLM batch plan, writes all `import_tasks` rows as
  `pending` (or `succeeded` on a full stage cache hit), stores the stage cache
  key and artifact prefix, and creates the job batch. Each file job runs the
  existing `cleanFile` batch cache and writes a per-file statistics JSON file
  under the stage cache. A finalizer aggregates the statistics, writes
  `clean-report.yaml`, and calls `complete_import_stage_and_enqueue_next`.
- `embeddings` uses one job per embedding batch (at most 128 texts or 200,000
  characters). Each job reads or computes its batch cache JSON, and the
  finalizer assembles the `.embeddings.bin` and completed sidecar of every
  file, including empty documents, then completes the stage.
- A planner outcome can be `deferred`: `runImportStage` returns without marking
  the stage succeeded. The stage stays `running` until the finalizer calls
  `complete_import_stage_and_enqueue_next`.
- `import_stages.batch_id` records the last batch of a stage. A retried planner
  reuses an active batch. A pause or pause now cancels the batch and leaves
  unfinished tasks; resume creates a new batch for unfinished tasks, reusing
  completed tasks and provider caches. A rerun deletes tasks, keeps the previous
  batch id as history, and starts a new batch key.
- The stage cache key and artifact prefix are stored before child jobs run, so
  children can write cache files while the stage is still `running`.

## Consequences

- One import can use several import worker loops and several pods. Files or
  embedding batches retry independently, and a provider cache hit costs no new
  call.
- The generic batch code has no import vocabulary and can be backported to
  `sveltekit-ssr-skeleton` with its migration, SQL functions and tests.
- `import_tasks` remains the import display and history table. A batch and its
  child jobs are the execution state; one batch never replaces the import task
  tree.
- Finalizer handlers must tolerate a retry. A second run sees the stage
  succeeded and returns `already_completed`; report and embedding file writes
  are idempotent.
- Provider calls become concurrent between jobs. Import queue concurrency is
  configured per worker; a global provider cap remains a separate concern when
  several pods run.
- A failed child stops pending siblings and makes the finalizer mark the import
  stage failed. The failed task stays visible in `import_tasks`.
