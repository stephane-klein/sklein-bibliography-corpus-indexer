-- Renames the flag for an immediate pause. The column keeps the same meaning:
-- the worker pauses the running stage at its next checkpoint.

ALTER TABLE imports
    RENAME COLUMN break_requested_at TO pause_now_requested_at;

COMMENT ON COLUMN imports.pause_now_requested_at IS
    'When set, the worker pauses the running stage at its next checkpoint and the import becomes paused; cleared by resume.';
