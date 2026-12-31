-- Removes the toc_review and markdown_clean import stages. The pipeline keeps
-- five stages: metadata, markdown, chunks, embeddings and index.

-- An active import job could still reference a removed stage. Stop before
-- changing the schema so the worker does not lose work mid-stage.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM jobs
         WHERE state IN ('pending', 'running')
           AND payload->>'importId' IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Cannot remove import stages while an import job is active';
    END IF;
END;
$$;

-- A published book built from markdown_clean comes from the cleaned files.
-- Clear the raw markdown cache references so a rerun from chunks cannot
-- publish the uncleaned text. The markdown stage stays succeeded without a
-- cache key, which makes rerun_import_from_stage refuse later stages.
UPDATE import_stages AS markdown
   SET cache_key = NULL,
       artifact_prefix = NULL
  FROM import_stages AS clean
 WHERE markdown.import_id = clean.import_id
   AND markdown.stage = 'markdown'
   AND clean.stage = 'markdown_clean'
   AND clean.state = 'succeeded';

UPDATE imports
   SET pause_at_stage = NULL
 WHERE pause_at_stage IN ('toc_review', 'markdown_clean');

DELETE FROM import_stages
 WHERE stage IN ('toc_review', 'markdown_clean');

-- UNIQUE (import_id, position) is checked row by row during UPDATE, so drop it
-- before renumbering and recreate it afterwards.
ALTER TABLE import_stages
    DROP CONSTRAINT import_stages_import_position_key;

UPDATE import_stages
   SET position = CASE stage
       WHEN 'metadata' THEN 1::smallint
       WHEN 'markdown' THEN 2::smallint
       WHEN 'chunks' THEN 3::smallint
       WHEN 'embeddings' THEN 4::smallint
       WHEN 'index' THEN 5::smallint
   END;

ALTER TABLE import_stages
    ADD CONSTRAINT import_stages_import_position_key UNIQUE (import_id, position);

ALTER TABLE imports
    DROP CONSTRAINT imports_pause_at_stage_check,
    ADD CONSTRAINT imports_pause_at_stage_check
        CHECK (pause_at_stage IS NULL OR pause_at_stage IN (
            'metadata', 'markdown', 'chunks', 'embeddings', 'index'
        ));

ALTER TABLE import_stages
    DROP CONSTRAINT import_stages_stage_check,
    DROP CONSTRAINT import_stages_position_check,
    ADD CONSTRAINT import_stages_stage_check CHECK (stage IN (
        'metadata', 'markdown', 'chunks', 'embeddings', 'index'
    )),
    ADD CONSTRAINT import_stages_position_check CHECK (position BETWEEN 1 AND 5);

ALTER TABLE imports
    DROP COLUMN toc_review_enabled,
    DROP COLUMN markdown_clean_enabled,
    DROP COLUMN llm_batch_enabled;

COMMENT ON TABLE import_stages IS
    'One row per pipeline stage for an import. The five rows are created with the import.';
COMMENT ON COLUMN import_stages.position IS
    'Stage order from 1 (metadata) to 5 (index).';
COMMENT ON COLUMN import_stages.state IS
    'pending: not started; running: executing; paused: paused by a scheduled pause or pause now request; succeeded: finished; failed: failed; skipped: without a handler or cancelled.';
