-- Asynchronous jobs and cron schedules.
-- The queue is the `jobs` table; `scheduled_tasks` holds the cron state.
-- `trigger_jobs_after_insert_notify()` is also defined in sqls/functions.sql,
-- which replaces this bootstrap copy on every `pnpm migrate`.

CREATE TABLE jobs (
    id           BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind         TEXT                     NOT NULL, -- Job handler name, registered in JOB_HANDLERS
    payload      JSONB                    NOT NULL DEFAULT '{}'::jsonb,
    state        TEXT                     NOT NULL DEFAULT 'pending',
    run_at       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    attempts     INTEGER                  NOT NULL DEFAULT 0,
    max_attempts INTEGER                  NOT NULL DEFAULT 5,
    started_at   TIMESTAMP WITH TIME ZONE, -- Time the current attempt was claimed; reset when the job returns to pending.
    locked_at    TIMESTAMP WITH TIME ZONE,
    locked_by    TEXT, -- Worker identity, "<hostname>:<pid>:<8 hex chars>"; NULL unless running
    last_error   TEXT,
    result       JSONB,
    created_at   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    finished_at  TIMESTAMP WITH TIME ZONE,

    CONSTRAINT jobs_state_check
        CHECK (state IN ('pending', 'running', 'succeeded', 'failed')),
    CONSTRAINT jobs_max_attempts_check
        CHECK (max_attempts >= 1),
    CONSTRAINT jobs_attempts_check
        CHECK (attempts >= 0 AND attempts <= max_attempts),
    CONSTRAINT jobs_lock_check
        CHECK (
            (state = 'running' AND locked_at IS NOT NULL AND locked_by IS NOT NULL)
            OR (state <> 'running' AND locked_at IS NULL AND locked_by IS NULL)
        )
);

CREATE INDEX idx_jobs_pending_run_at
    ON jobs (run_at, id)
    WHERE state = 'pending';

CREATE INDEX idx_jobs_running_locked_at
    ON jobs (locked_at)
    WHERE state = 'running';

CREATE TABLE scheduled_tasks (
    name               TEXT                     PRIMARY KEY,
    kind               TEXT                     NOT NULL, -- Job handler name, registered in JOB_HANDLERS
    cron               TEXT                     NOT NULL,
    timezone           TEXT                     NOT NULL DEFAULT 'UTC',
    payload            JSONB                    NOT NULL DEFAULT '{}'::jsonb,
    next_run_at        TIMESTAMP WITH TIME ZONE NOT NULL,
    last_occurrence_at TIMESTAMP WITH TIME ZONE,
    created_at         TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX idx_scheduled_tasks_next_run_at
    ON scheduled_tasks (next_run_at);

COMMENT ON TABLE jobs IS
    'Queue of asynchronous jobs: one row per job, claimed with FOR UPDATE SKIP LOCKED.';
COMMENT ON COLUMN jobs.kind IS
    'Job handler name, registered in JOB_HANDLERS.';
COMMENT ON COLUMN jobs.payload IS
    'JSON input passed to the handler.';
COMMENT ON COLUMN jobs.state IS
    'pending: waiting or retrying; running: claimed; succeeded: finished; failed: attempts exhausted.';
COMMENT ON COLUMN jobs.run_at IS
    'Earliest time the job may be claimed, and the next retry time after a failure.';
COMMENT ON COLUMN jobs.attempts IS
    'Number of claims so far, incremented when a worker claims the job.';
COMMENT ON COLUMN jobs.max_attempts IS
    'Number of claims allowed, including the first run.';
COMMENT ON COLUMN jobs.started_at IS
    'Time the current attempt was claimed; reset when the job returns to pending.';
COMMENT ON COLUMN jobs.locked_at IS
    'Last heartbeat from the worker that owns the job; NULL unless state = running.';
COMMENT ON COLUMN jobs.locked_by IS
    'Worker identifier that claimed the job, formatted by the worker as "<hostname>:<pid>:<8 hex chars>"; it is an ownership token, not a process name. NULL unless state = running.';
COMMENT ON COLUMN jobs.last_error IS
    'Last failure message, truncated to 2000 characters by fail_job.';
COMMENT ON COLUMN jobs.result IS
    'JSON value returned by the handler on success.';
COMMENT ON COLUMN jobs.finished_at IS
    'Time the job reached succeeded or failed.';
COMMENT ON TABLE scheduled_tasks IS
    'Cron schedules owned by the worker; next_run_at is the compare-and-swap key that prevents duplicate occurrences.';
COMMENT ON COLUMN scheduled_tasks.next_run_at IS
    'Next occurrence to enqueue; the compare-and-swap key used by enqueue_due_scheduled_task.';
COMMENT ON COLUMN scheduled_tasks.last_occurrence_at IS
    'Scheduled occurrence that was last turned into a job, not the time the job ran.';

CREATE OR REPLACE FUNCTION trigger_jobs_after_insert_notify()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_notify('jobs_ready', '');
    RETURN NEW;
END;
$$;

CREATE TRIGGER jobs_notify_ready
AFTER INSERT ON jobs
FOR EACH ROW
EXECUTE FUNCTION trigger_jobs_after_insert_notify();

COMMENT ON TRIGGER jobs_notify_ready ON jobs IS
    'Sends pg_notify on jobs_ready so an idle worker claims the new job without waiting for the poll.';
