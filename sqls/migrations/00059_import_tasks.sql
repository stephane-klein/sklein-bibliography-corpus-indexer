-- Child tasks created by an import stage when the stage knows its units of
-- work: one per Markdown file, LLM batch or embedding batch. The rows are
-- tracked for the live import page; each task belongs to one import_stages row.

CREATE TABLE import_tasks (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    stage_id       BIGINT NOT NULL REFERENCES import_stages(id) ON DELETE CASCADE,
    parent_task_id BIGINT REFERENCES import_tasks(id) ON DELETE CASCADE,
    position       INTEGER NOT NULL,
    title          TEXT NOT NULL,
    state          TEXT NOT NULL DEFAULT 'pending',
    cache_key      TEXT,
    result         JSONB NOT NULL DEFAULT '{}'::jsonb,
    error          TEXT,
    started_at     TIMESTAMPTZ,
    finished_at    TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT import_tasks_position_check CHECK (position >= 0),
    CONSTRAINT import_tasks_title_check CHECK (length(btrim(title)) > 0),
    CONSTRAINT import_tasks_state_check
        CHECK (state IN ('pending', 'running', 'paused', 'succeeded', 'failed', 'skipped')),
    CONSTRAINT import_tasks_stage_position_key UNIQUE (stage_id, position)
);

CREATE INDEX idx_import_tasks_stage_position
    ON import_tasks (stage_id, position);

CREATE INDEX idx_import_tasks_parent_task_id
    ON import_tasks (parent_task_id)
    WHERE parent_task_id IS NOT NULL;

COMMENT ON TABLE import_tasks IS
    'Child tasks created by an import stage for its units of work: one per Markdown file, LLM batch or embedding batch. The tree is grouped under import_stages and deleted with its stage.';

COMMENT ON COLUMN import_tasks.stage_id IS
    'Import stage that owns this task.';
COMMENT ON COLUMN import_tasks.parent_task_id IS
    'Optional parent task when a stage reports grouped work; NULL for a top-level task.';
COMMENT ON COLUMN import_tasks.position IS
    'Stable zero-based position of the task in its stage; identifies the task across retries.';
COMMENT ON COLUMN import_tasks.title IS
    'Human-readable title shown in the import tree, for example a file path or batch label.';
COMMENT ON COLUMN import_tasks.state IS
    'pending: not started; running: executing; paused: interrupted; succeeded: finished; failed: failed; skipped: nothing to do.';
COMMENT ON COLUMN import_tasks.cache_key IS
    'Content-addressed key of the task work, reused to explain a cache hit.';
COMMENT ON COLUMN import_tasks.result IS
    'JSONB summary of the task work, including cache_hit and processed counts.';
COMMENT ON COLUMN import_tasks.error IS
    'Last failure message of the task, truncated to 2000 characters.';
COMMENT ON COLUMN import_tasks.started_at IS
    'When the current or last attempt of the task started.';
COMMENT ON COLUMN import_tasks.finished_at IS
    'When the task reached succeeded, failed or skipped.';
COMMENT ON COLUMN import_tasks.created_at IS
    'When the task row was created.';
COMMENT ON COLUMN import_tasks.updated_at IS
    'When the task row last changed.';

-- trigger_import_tasks_before_update_set_updated_at() is defined in
-- sqls/functions.sql, which replaces this bootstrap copy on every `pnpm migrate`.
CREATE OR REPLACE FUNCTION trigger_import_tasks_before_update_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

CREATE TRIGGER import_tasks_set_updated_at
    BEFORE UPDATE ON import_tasks
    FOR EACH ROW
    EXECUTE FUNCTION trigger_import_tasks_before_update_set_updated_at();

COMMENT ON TRIGGER import_tasks_set_updated_at ON import_tasks IS
    'Sets import_tasks.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';
