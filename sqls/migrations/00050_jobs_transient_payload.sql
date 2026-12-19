-- A job may carry input that must not stay in the job history once the job
-- ends, such as a rendered email body or a link with a token. The durable
-- payload stays for debugging; the transient payload is cleared on success
-- and on terminal failure. complete_job, fail_job, requeue_expired_jobs and
-- stop_job in sqls/functions.sql perform that clearing.

ALTER TABLE jobs
    ADD COLUMN transient_payload JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN jobs.payload IS
    'JSON input passed to the handler. Kept in the job history after the job ends.';

COMMENT ON COLUMN jobs.transient_payload IS
    'JSON input passed to the handler for this run only, such as a rendered email body or a link with a token. Cleared when the job succeeds or fails for good; kept across retries while the job is pending.';
