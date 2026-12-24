-- A job batch groups child jobs that share one finalizer job. Each child job
-- carries batch_id; the batch records the shared state, counters and the
-- finalizer that runs once all children are terminal.

CREATE TABLE job_batches (
    id                         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    batch_key                  TEXT UNIQUE,
    kind                       TEXT NOT NULL,
    state                      TEXT NOT NULL DEFAULT 'running',
    cancel_pending_on_failure  BOOLEAN NOT NULL DEFAULT true,
    finalize_kind              TEXT NOT NULL,
    finalize_queue             TEXT NOT NULL DEFAULT 'default'
        CHECK (finalize_queue IN ('default', 'mail', 'import', 'pricing')),
    finalize_payload           JSONB NOT NULL DEFAULT '{}'::jsonb,
    finalize_job_id            BIGINT REFERENCES jobs(id) ON DELETE SET NULL,
    result                     JSONB NOT NULL DEFAULT '{}'::jsonb,
    error                      TEXT,
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at                TIMESTAMPTZ,

    CONSTRAINT job_batches_kind_check CHECK (length(btrim(kind)) > 0),
    CONSTRAINT job_batches_finalize_kind_check CHECK (length(btrim(finalize_kind)) > 0),
    CONSTRAINT job_batches_state_check
        CHECK (state IN ('running', 'finalizing', 'succeeded', 'failed', 'cancelled'))
);

CREATE INDEX idx_job_batches_finalize_job_id
    ON job_batches (finalize_job_id)
    WHERE finalize_job_id IS NOT NULL;

COMMENT ON TABLE job_batches IS
    'Groups child jobs that share one finalizer job. The finalizer is enqueued once when no child job is pending or running.';
COMMENT ON COLUMN job_batches.id IS
    'Batch identifier referenced by jobs.batch_id.';
COMMENT ON COLUMN job_batches.batch_key IS
    'Optional idempotence key; a second call with the same key returns the existing batch. NULL allows duplicate batches.';
COMMENT ON COLUMN job_batches.kind IS
    'Kind of the child jobs in this batch.';
COMMENT ON COLUMN job_batches.state IS
    'running: children are active; finalizing: all children are terminal and the finalizer is enqueued; succeeded or failed: the finalizer ended; cancelled: the batch was stopped explicitly.';
COMMENT ON COLUMN job_batches.cancel_pending_on_failure IS
    'When true, the first terminal child failure stops the pending sibling jobs of the batch.';
COMMENT ON COLUMN job_batches.finalize_kind IS
    'Job kind enqueued once all child jobs are terminal.';
COMMENT ON COLUMN job_batches.finalize_queue IS
    'Queue of the finalizer job.';
COMMENT ON COLUMN job_batches.finalize_payload IS
    'JSON payload merged into the finalizer payload; batchId is always added.';
COMMENT ON COLUMN job_batches.finalize_job_id IS
    'Finalizer job created for this batch, or NULL before all children are terminal.';
COMMENT ON COLUMN job_batches.result IS
    'JSON summary of the child jobs when finalization starts: jobs, succeeded and failed counts.';
COMMENT ON COLUMN job_batches.error IS
    'First child failure error, or the terminal finalizer error, truncated to 2000 characters.';
COMMENT ON COLUMN job_batches.created_at IS
    'When the batch row was created.';
COMMENT ON COLUMN job_batches.updated_at IS
    'When the batch row last changed.';
COMMENT ON COLUMN job_batches.finished_at IS
    'When the batch reached succeeded, failed or cancelled.';

ALTER TABLE jobs
    ADD COLUMN batch_id BIGINT REFERENCES job_batches(id) ON DELETE SET NULL;

CREATE INDEX idx_jobs_batch_id
    ON jobs (batch_id)
    WHERE batch_id IS NOT NULL;

COMMENT ON COLUMN jobs.batch_id IS
    'Child job batch, or NULL for a standalone job or a batch finalizer.';
