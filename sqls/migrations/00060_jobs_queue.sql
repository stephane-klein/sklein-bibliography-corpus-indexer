-- Named queues let each worker reserve concurrency for one workload. Existing
-- rows keep their current payload and receive a queue from their kind.

ALTER TABLE jobs
    ADD COLUMN queue TEXT NOT NULL DEFAULT 'default'
        CHECK (queue IN ('default', 'mail', 'import', 'pricing'));

ALTER TABLE scheduled_tasks
    ADD COLUMN queue TEXT NOT NULL DEFAULT 'default'
        CHECK (queue IN ('default', 'mail', 'import', 'pricing'));

UPDATE jobs
SET queue = CASE
    WHEN kind IN ('email.send', 'email.invitation', 'email.inviter_notification') THEN 'mail'
    WHEN kind = 'import.stage' THEN 'import'
    WHEN kind = 'pricing.refresh' THEN 'pricing'
    ELSE 'default'
END;

UPDATE scheduled_tasks
SET queue = CASE
    WHEN kind IN ('email.send', 'email.invitation', 'email.inviter_notification') THEN 'mail'
    WHEN kind = 'import.stage' THEN 'import'
    WHEN kind = 'pricing.refresh' THEN 'pricing'
    ELSE 'default'
END;

DROP INDEX IF EXISTS idx_jobs_pending_run_at;

CREATE INDEX idx_jobs_pending_queue_run_at
    ON jobs (queue, run_at, id)
    WHERE state = 'pending';

COMMENT ON COLUMN jobs.queue IS
    'Worker queue claimed by the matching worker loop: default, mail, import or pricing.';
COMMENT ON COLUMN scheduled_tasks.queue IS
    'Job queue used for occurrences of this schedule.';
