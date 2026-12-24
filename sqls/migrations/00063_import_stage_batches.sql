-- Links an import stage to the last batch it dispatched. The row is updated
-- atomically with the stage cache prefix when the planner creates the batch;
-- it stays as history after the stage finishes.

ALTER TABLE import_stages
    ADD COLUMN batch_id BIGINT REFERENCES job_batches(id) ON DELETE SET NULL;

COMMENT ON COLUMN import_stages.batch_id IS
    'Last job batch dispatched by this stage, or NULL before the first batch and for sequential stages.';
