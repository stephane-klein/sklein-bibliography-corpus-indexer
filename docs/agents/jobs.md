# Jobs and Cron Schedules

## Purpose

The application runs asynchronous jobs and recurring cron tasks without Redis or
another service. The queue is the `jobs` table; the cron state is the
`scheduled_tasks` table. Both live in the application PostgreSQL schema. The
rationale is in [ADR 012](../decisions/2026-12_012-postgresql-job-queue.md).

The queue implementation is deliberately small. Each queue runs a configured
number of worker loops in each worker process, and the job kinds, queues and
schedules are declared in code. For now, there is no REST endpoint for jobs or
schedules, no dashboard, no dead-letter queue, no priority within a queue, and
no pub/sub.

## Files

| File                                                                                                     | Purpose                                                 |
| :------------------------------------------------------------------------------------------------------- | :------------------------------------------------------ |
| [`sqls/migrations/00046_jobs.sql`](../../sqls/migrations/00046_jobs.sql)                                 | Tables, indexes and the `jobs` notification trigger     |
| [`sqls/migrations/00062_job_batches.sql`](../../sqls/migrations/00062_job_batches.sql)                   | `job_batches`, `jobs.batch_id` and indexes              |
| [`sqls/migrations/00063_import_stage_batches.sql`](../../sqls/migrations/00063_import_stage_batches.sql) | `import_stages.batch_id`                                |
| [`sqls/functions.sql`](../../sqls/functions.sql)                                                         | SQL functions                                           |
| [`src/lib/server/jobs/enqueue.js`](../../src/lib/server/jobs/enqueue.js)                                 | `enqueueJob`, the server-side enqueue function          |
| [`src/lib/server/jobs/errors.js`](../../src/lib/server/jobs/errors.js)                                   | `NonRetryableJobError` for deterministic job failures   |
| [`src/lib/server/jobs/batches.js`](../../src/lib/server/jobs/batches.js)                                 | `loadJobBatch` and `cancelJobBatch` helpers             |
| [`src/lib/server/jobs/handlers.js`](../../src/lib/server/jobs/handlers.js)                               | `JOB_HANDLERS` and the example handler                  |
| [`src/lib/server/jobs/queues.js`](../../src/lib/server/jobs/queues.js)                                   | Queue definitions, kind routing and concurrency         |
| [`src/lib/server/jobs/schedules.js`](../../src/lib/server/jobs/schedules.js)                             | `SCHEDULES`, the cron tasks owned by the worker         |
| [`src/lib/server/jobs/time.js`](../../src/lib/server/jobs/time.js)                                       | Pure `nextScheduledRun` and `nextRetryAt` helpers       |
| [`src/lib/server/jobs/worker.js`](../../src/lib/server/jobs/worker.js)                                   | Worker loops, heartbeat, recovery and scheduler         |
| [`src/worker.js`](../../src/worker.js)                                                                   | Separate worker entry point                             |
| [`test/jobs/worker.test.js`](../../test/jobs/worker.test.js)                                             | Pure tests for cron and retry                           |
| [`test/jobs/queues.test.js`](../../test/jobs/queues.test.js)                                             | Pure tests for queue routing and concurrency            |
| [`test/jobs/db.js`](../../test/jobs/db.js)                                                               | Database tests for the queue functions (`pnpm test:db`) |

## Tables and states

`jobs` holds one row per job. The table, its columns and the notification trigger
are documented with `COMMENT ON` in
[`sqls/migrations/00046_jobs.sql`](../../sqls/migrations/00046_jobs.sql),
[`sqls/migrations/00050_jobs_transient_payload.sql`](../../sqls/migrations/00050_jobs_transient_payload.sql)
and [`sqls/migrations/00060_jobs_queue.sql`](../../sqls/migrations/00060_jobs_queue.sql).
The `queue` column is `mail`, `import`, `pricing` or `default`, and a claim reads
only the requested queue.

The schema enforces the lock invariant: a `running` row has both `locked_at` and
`locked_by`; every other state has both null. The worker identifier is generated
once per worker process by `createWorkerId()` in
`src/lib/server/jobs/worker.js`; it is not a database object. The hostname and
PID help an operator find the process, and the random suffix separates two
workers that reuse the same PID.

`scheduled_tasks` holds one row per cron schedule: `name`, `kind`, `queue`,
`cron`, `timezone`, `payload`, `next_run_at`, `last_occurrence_at`, and
`created_at`. `next_run_at` is the compare-and-swap key for the next occurrence.

`job_batches` groups child jobs that share one finalizer job. The table stores
an optional unique `batch_key`, the child job `kind`, `state`,
`cancel_pending_on_failure`, the finalizer kind, queue and payload, the
finalizer job id, a result summary, an error and timestamps. `jobs.batch_id`
references the batch for every child job; standalone jobs and finalizers have a
null `batch_id`. The generic design is in
[ADR 014](../decisions/2026-12_014-generic-job-batches.md).

## Job lifecycle

1. The server code calls `enqueueJob` with a durable `payload` and an optional
   `transientPayload`, and inserts a row into `jobs` with `state = 'pending'` and
   the queue mapped from its kind. The `AFTER INSERT` trigger sends
   `pg_notify('jobs_ready', '')`.
2. An idle worker loop is woken by the notification, or by its five-second poll,
   and calls `claim_job` for its own queue.
3. `claim_job` selects the oldest due pending row in that queue with
   `FOR UPDATE SKIP LOCKED`, sets `state = 'running'`, increments `attempts`, and
   stores `started_at`, `locked_at`, and the worker identifier.
4. The worker sends a heartbeat every 30 seconds. `heartbeat_job` returns false
   when the claim is lost; the worker then aborts the handler.
5. On success, `complete_job` stores the result, clears `transient_payload`, sets
   `succeeded` and settles the job batch. On failure, `fail_job` sets `pending`
   with a backoff delay and keeps `transient_payload` for the retry, or sets
   `failed` when `attempts >= max_attempts`, clears `transient_payload` and
   settles the job batch. When the handler throws `NonRetryableJobError`, the
   worker calls `fail_job_permanently` instead, so the job becomes `failed`
   immediately with no retry date and settles its batch.
6. `requeue_expired_jobs` runs at worker start and every minute. It releases rows
   whose heartbeat is older than the lock timeout. When attempts are exhausted,
   it marks the row `failed`, clears `transient_payload` and settles the job
   batch.

`fail_job` receives the retry time from `nextRetryAt`: 30 seconds after the first
failure, then 60, 120, and so on, capped at one hour.

A `NonRetryableJobError` marks a deterministic failure that a new attempt cannot
fix, such as an LLM response truncated at its output token limit. The worker
does not compute a retry time for it. It sets the job `failed`, clears
`transient_payload`, settles the job batch and tags the Rustrak event with
`retryable=false`. Network errors, timeouts and provider server errors stay
retryable.

`stop_job` also clears `transient_payload` when an operator stops a job, because
the stopped job is failed for good; it settles the job batch too.

## Job batches

`enqueue_job_batch` creates one `job_batches` row and all child `jobs` in the
same transaction. A non-null `batch_key` makes the call idempotent: a second
call returns the existing batch without adding jobs. Each job payload is an
object; the caller supplies the child kind, queue, finalizer kind, queue and
payload. An empty job array enqueues the finalizer immediately.

`advance_job_batch` locks the batch row after a terminal child job. While
another child is `pending` or `running` it returns. When none remains it stores
`{ jobs, succeeded, failed }` in `result`, creates the single finalizer job
with the batch `batchId` added to the payload, stores `finalize_job_id` and
moves the batch to `finalizing`. With `cancel_pending_on_failure = true`, the
first terminal child failure also marks pending siblings `failed` with the
message `cancelled because a batch sibling failed`; running siblings finish
first.

`settle_job_batch_after_terminal` moves a batch to `succeeded` or `failed` when
its finalizer job succeeds or fails for good. A finalizer that succeeds while
any child failed settles the batch as `failed`. `cancel_job_batch` stops pending
children, marks the batch `cancelled` and does not enqueue the finalizer; a
running child that later finishes does not change a cancelled batch.
`get_job_batch` returns the batch with its counters, finalizer id and child jobs
as JSONB.

Batch child and finalizer jobs are ordinary job kinds with their own handler.
They inherit retries, heartbeats and the queue. A handler must still be
idempotent: the worker can replay a job after a crash, and the finalizer is
created once but can be retried like any other job.

## Transient payload

A job carries two JSON objects:

- `payload` is the durable input. It stays in the job history after the job ends,
  so it is a good place for identifiers and small metadata.
- `transient_payload` is input for the current run that must not outlive the job,
  such as a rendered email body or a link with a token.

The handler receives `payload` as its first argument and `transientPayload` in
its context. `enqueueJob` fills both columns. The SQL functions clear
`transient_payload` when the job succeeds or reaches a terminal `failed` state; a
`pending` retry keeps it. The cleared value is no longer in the live table, but
it can still exist in PostgreSQL backups and write-ahead logs.

## Email jobs

Email sending runs through the queue. The server code renders the message and
inserts a job; the worker calls the SMTP transport. The route response no longer
waits for SMTP.

| Kind                         | `payload`      | `transient_payload`                      | Effect after a successful send           |
| :--------------------------- | :------------- | :--------------------------------------- | :--------------------------------------- |
| `email.send`                 | `{}`           | `to`, `subject`, `text`, optional `html` | none                                     |
| `email.invitation`           | `invitationId` | same message fields                      | inserts one `invitation_email_sends` row |
| `email.inviter_notification` | `invitationId` | same message fields                      | sets `invitations.inviter_notified_at`   |

The email job handlers live in `src/lib/server/jobs/handlers.js`. Callers call
`enqueueJob` directly; `src/lib/server/email/invitation.js` renders the
invitation templates. The `send-test-mail` API queues an `email.send` job too,
so calling it exercises the full queue and worker path.

A mail job can run twice after a worker crash. A duplicate email is possible
when the worker dies after SMTP accepted the message and before `complete_job`
marks the job succeeded. The handlers are not exactly-once.

## What a killed worker means

When a worker is killed, its running row keeps `state = 'running'` and its last
heartbeat. No other worker can claim it while it is running.

After the lock timeout, which is two minutes by default, `requeue_expired_jobs`
moves the row back to `pending`, or to `failed` when attempts are exhausted. A
later worker claims it and runs the handler again.

A job can therefore run more than once after a crash, a lost heartbeat, or a
network partition. Every handler must be idempotent. For an external effect,
write a stable key or check the result before repeating the action. The example
`demo.wait` handler only sleeps and is safe; a real import or mail handler must
carry its own idempotency.

The process web shutdown is bounded by `src/lib/server/lifecycle.js`. A job that
does not finish within that bound is left `running` and is replayed after the
lock timeout.

## Cron

`SCHEDULES` in `src/lib/server/jobs/schedules.js` declares the schedules. It
defines `stats.daily` at `15 0 * * *` in `Europe/Paris` to record yesterday's
anonymous activity totals. It also defines `pricing.refresh` at `30 3 * * *` in
`Europe/Paris` to refresh `model_prices` from models.dev and LiteLLM; its upsert
never overwrites rows with `source = 'manual'`. At worker start, `syncSchedules`
calls `register_scheduled_task` for each entry, storing the queue mapped from
the job kind, and `delete_scheduled_tasks_except` for the names that disappeared.
The SQL function preserves `next_run_at` when the cron expression and the
timezone did not change.

Every 30 seconds, the scheduler reads the rows whose `next_run_at` is due, uses
`nextScheduledRun` (croner) to compute the next occurrence, and calls
`enqueue_due_scheduled_task`. That function compares the expected `next_run_at`,
advances the row and inserts the job in one statement. Two workers therefore
cannot enqueue the same occurrence.

A schedule that was due while no worker was running is caught up once: the first
missed occurrence is enqueued, then the schedule advances to the next occurrence
after the current time. Occurrences after the first missed one are skipped.

At worker start, `startJobWorker` also calls
`enqueue_initial_pricing_refresh()`. The SQL function enqueues one
`pricing.refresh` job when `model_prices` has no row with
`source <> 'manual'`, so the two manual Voyage rows from the migration do not
count as fetched prices. An advisory transaction lock and the check for an
existing pending or running `pricing.refresh` job prevent duplicates when
several workers start together. Once a fetched price row exists, later worker
starts do not enqueue the job again; the daily schedule owns later refreshes.

## Worker modes

The web process starts no worker by default. `node build/index.js` serves pages
and HTTP requests only.

- **Separate container (nominal).** `entrypoint.sh worker` runs `src/migrate.js`
  then `src/worker.js`. The image is the same as the web application.
- **In-process (opt-in).** `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_WORKER_MODE=in-process`
  makes `src/hooks.server.js` start the same worker module inside the web
  process.
- **Helm.** The chart sets `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_WORKER_MODE` from
  `worker.mode`, default `in-process`, so the deployed web pod also runs the
  worker. The optional `worker.deployment.enabled` value renders a separate
  `worker` Deployment that runs `entrypoint.sh worker` with the same
  image and environment as the web container. When it is enabled, the chart
  sets the web worker mode to an empty string. The worker pods carry
  `app.kubernetes.io/name: sklein-bibliography-corpus-indexer-worker` so the web
  Service and web Deployment selectors do not match them.
- **Development.** `pnpm worker` runs the separate entry point, and
  `pitchfork.toml` declares a `worker` daemon that depends on `migrate`.
  The `webapp` and `preview` daemons depend on `worker`, so starting the web
  application also starts the worker. The worker daemon watches
  `src/worker.js`, `src/lib/server/**/*.js` and `src/lib/shared/**/*.js`; Pitchfork
  restarts it after a source change with a one-second debounce. A running job is
  interrupted by `SIGTERM` and retried by the queue.

### Queues and concurrency

`src/lib/server/jobs/queues.js` declares the queues and their job kinds:

- `mail` — `email.send`, `email.invitation`, `email.inviter_notification`;
- `import` — `import.stage`, `import.markdown_clean.file`,
  `import.markdown_clean.finalize`, `import.embeddings.batch`,
  `import.embeddings.finalize`;
- `pricing` — `pricing.refresh`;
- `default` — every other kind (`stats.daily`, `bm25.reindex`, `demo.wait`).

`startJobWorker` starts one loop per concurrency slot for each queue. The
`mail` queue defaults to 20 loops and the `import` queue to 10 loops; these two
values can be changed with `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_MAIL_CONCURRENCY`
and `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_IMPORT_CONCURRENCY`. The `pricing`
and `default` queues stay at one loop. Each loop claims only jobs from its own
queue. Several worker processes or pods can run in parallel; `FOR UPDATE SKIP
LOCKED` keeps their claims disjoint. A long import therefore cannot delay a
mail job.

### Configuration

| Variable                                                      | Default | Meaning                                       |
| :------------------------------------------------------------ | :------ | :-------------------------------------------- |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_WORKER_MODE`              | unset   | Set to `in-process` to start a worker in web  |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_MAIL_CONCURRENCY`     | 20      | Worker loops for the `mail` queue             |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_IMPORT_CONCURRENCY`   | 10      | Worker loops for the `import` queue           |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_HEARTBEAT_SECONDS`    | 30      | Heartbeat interval while a job runs           |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_LOCK_TIMEOUT_SECONDS` | 120     | Delay before a stopped heartbeat is recovered |
| `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL`             | —       | PostgreSQL connection string                  |

The two job timing variables are useful in tests: use `10` and `2` to avoid
waiting two minutes for a recovery scenario.

## Import jobs

An `import.stage` job runs one stage of an import. Its payload is
`{ "importId": "<id>", "stage": "<stage>" }`. The handler lives in
`src/lib/server/imports/stage-runner.js` and dispatches to the stage handler in
`src/lib/server/imports/`. Stage transitions are stored functions in
`sqls/functions.sql`; see [`imports.md`](imports.md) for the pipeline.

The `markdown_clean` and `embeddings` stage jobs plan their tasks and start a
job batch instead of doing every provider call in one job. They return a
`deferred` outcome: the stage stays `running`, the child jobs work in the
`import` queue, and the batch finalizer completes the stage through
`complete_import_stage_and_enqueue_next`. `markdown_clean` uses one child per Markdown file and `embeddings` one child per
embedding batch. Their payloads carry `importId` and `stage`; `importId` lets
the active job guards of rerun, delete and the import page cover stage jobs,
batch children and finalizers. `cancel_import` cancels active batches and
pending jobs; running jobs stop at their next checkpoint.

When the final `index` stage succeeds, its SQL completion transition inserts
one `bm25.reindex` job with payload `{}` in the same transaction. The handler
calls `reindexBm25()` from `src/lib/server/bm25-reindex.js`. A failed job uses
a fixed 60 second retry delay, configured in `JOB_RETRY_POLICIES`; other job
kinds keep the exponential delay. Retries stop at `max_attempts` and the job
enters `failed` with its last error.

## Adding a job kind

1. Add a handler to `JOB_HANDLERS` in `src/lib/server/jobs/handlers.js`. The
   handler receives `(payload, { job, transientPayload, signal, workerId })` and
   returns a JSON-serializable value. Add the kind to `JOB_QUEUE_BY_KIND` in
   `src/lib/server/jobs/queues.js`; an unmapped kind uses the `default` queue.
2. Make the handler idempotent: it can run twice after a crash.
3. Call `enqueueJob` from the server code that owns the action: a
   `+page.server.js` action, a `+server.js` handler, or a script. There is no
   jobs REST endpoint.

`JOB_HANDLERS` is the source of truth for the kinds. `enqueueJob` refuses a kind
whose key is absent. A direct SQL insert can use any kind; the worker marks an
unknown kind as failed with a clear error.

## Job uniqueness

Job uniqueness is not implemented for now: nothing prevents two jobs of the same
kind from running at the same time. It will be added if an application needs it.

The method discussed for later is a partial unique index on `jobs (kind)` where
the state is `pending` or `running`, plus an `enqueueJob` option that ignores a
duplicate.

## Adding a schedule

1. Add an entry to `SCHEDULES` in
   [`src/lib/server/jobs/schedules.js`](../../src/lib/server/jobs/schedules.js)
   with `name`, `kind`, `cron`, `timezone`, and `payload`.
2. The `kind` must have a handler in `JOB_HANDLERS` in
   [`src/lib/server/jobs/handlers.js`](../../src/lib/server/jobs/handlers.js).
3. Restart the worker. `syncSchedules` in
   [`src/lib/server/jobs/worker.js`](../../src/lib/server/jobs/worker.js) upserts
   the row and computes the first `next_run_at` after the current time.

## Inspecting the queue

```sql
-- Queue depth and states
SELECT state, count(*) FROM jobs GROUP BY state ORDER BY state;

-- The jobs of one kind, newest first
SELECT id, state, attempts, last_error, created_at
FROM jobs
WHERE kind = 'stats.daily'
ORDER BY id DESC
LIMIT 20;

-- The schedule state
SELECT name, cron, timezone, next_run_at, last_occurrence_at
FROM scheduled_tasks
ORDER BY name;
```

The functions are readable with `\df claim_job`, `\df enqueue_due_scheduled_task`,
and the tables with `\d jobs` and `\d scheduled_tasks`.

An operator can mark a pending or running job failed with `SELECT stop_job(id)`.

## Testing

- `pnpm test` runs the pure tests: cron next run and retry backoff.
- `pnpm test:db` runs the database tests against a separate local database whose
  name ends with `_test`. It requires
  `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL`, which mise provides when
  the project's postgres daemon is running. The runner recreates the test
  database and loads the migrations before the tests. Each test runs in a
  transaction that is rolled back. No worker connects to the test database.
- `pnpm migrate` twice confirms that `sqls/functions.sql` is idempotent and
  silent.
