-- Adds the cancelled terminal state for imports. The cancel_import function
-- marks remaining stages skipped with reason import_cancelled.

ALTER TABLE imports
    DROP CONSTRAINT imports_state_check;

ALTER TABLE imports
    ADD CONSTRAINT imports_state_check
        CHECK (state IN (
            'pending', 'running', 'waiting_confirmation', 'paused', 'succeeded', 'failed', 'cancelled'
        ));

COMMENT ON COLUMN imports.state IS
    'pending: queued or waiting for a worker; running: a stage is executing; waiting_confirmation: a readable slug conflict awaits admin confirmation; paused: stopped before a stage or by a pause now request; succeeded: all stages succeeded or skipped; failed: a stage failed; cancelled: an administrator cancelled the import.';
COMMENT ON COLUMN imports.finished_at IS
    'When the import reached succeeded, failed or cancelled.';
