-- Stores the progress of a running import stage, so the import page can show it.

ALTER TABLE import_stages
    ADD COLUMN progress JSONB;

COMMENT ON COLUMN import_stages.progress IS
    'Progress of the current or last attempt: step, and for a step with a known length done and total. NULL before the first report. The worker writes it at most every two seconds.';
