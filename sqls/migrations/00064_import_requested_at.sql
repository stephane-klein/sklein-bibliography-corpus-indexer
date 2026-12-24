-- Records when the latest import request was received. The duration shown for
-- an import runs from this time to finished_at, so pauses, queue time, upload
-- time and retries all count. Existing imports keep their previous duration
-- anchor from created_at.

ALTER TABLE imports
    ADD COLUMN requested_at TIMESTAMPTZ;

UPDATE imports
   SET requested_at = created_at;

ALTER TABLE imports
    ALTER COLUMN requested_at SET DEFAULT now(),
    ALTER COLUMN requested_at SET NOT NULL;

COMMENT ON COLUMN imports.requested_at IS
    'When the latest import request was received, including upload time. Reset by rerun_import_from_stage; the displayed total duration runs from requested_at to finished_at.';
