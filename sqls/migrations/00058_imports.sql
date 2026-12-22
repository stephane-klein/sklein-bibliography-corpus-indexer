-- Imports and their seven pipeline stages. An import records the uploaded
-- source file, the derived root identity and the stage state.

CREATE TABLE imports (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    source_file_name TEXT NOT NULL,
    source_content_type TEXT NOT NULL,
    source_byte_size BIGINT NOT NULL,
    source_sha256 TEXT NOT NULL,
    source_object_key TEXT NOT NULL,
    root_nanoid TEXT NOT NULL UNIQUE,
    title TEXT,
    title_slug TEXT,
    root_slug TEXT,
    state TEXT NOT NULL DEFAULT 'pending',
    pause_at_stage TEXT,
    toc_review_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    markdown_clean_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    llm_batch_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    break_requested_at TIMESTAMPTZ,
    slug_conflict_root_nanoid TEXT,
    slug_confirmed_at TIMESTAMPTZ,
    root_deleted_at TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,

    CONSTRAINT imports_source_byte_size_check CHECK (source_byte_size > 0),
    CONSTRAINT imports_source_sha256_check CHECK (source_sha256 ~ '^sha256:[0-9a-f]{64}$'),
    CONSTRAINT imports_source_content_type_check
        CHECK (source_content_type IN ('application/epub+zip', 'application/pdf')),
    CONSTRAINT imports_root_nanoid_check CHECK (root_nanoid ~ '^[0-9a-z]{10}$'),
    CONSTRAINT imports_state_check
        CHECK (state IN ('pending', 'running', 'waiting_confirmation', 'paused', 'succeeded', 'failed')),
    CONSTRAINT imports_pause_at_stage_check
        CHECK (pause_at_stage IS NULL OR pause_at_stage IN (
            'metadata', 'toc_review', 'markdown', 'markdown_clean', 'chunks', 'embeddings', 'index'
        ))
);

CREATE UNIQUE INDEX idx_imports_active_source_sha256
    ON imports (source_sha256)
    WHERE root_deleted_at IS NULL;

CREATE INDEX idx_imports_created_at
    ON imports (created_at DESC, id DESC);

CREATE INDEX idx_imports_owner_created_at
    ON imports (owner_user_id, created_at DESC)
    WHERE owner_user_id IS NOT NULL;

COMMENT ON TABLE imports IS
    'One uploaded EPUB or PDF source file and its import pipeline state. The source object lives in the imports bucket; root_nanoid is the stable root node identity assigned at creation.';

COMMENT ON COLUMN imports.owner_user_id IS
    'Account that uploaded the import; the configured admin account for the admin token. NULL when the account is deleted.';
COMMENT ON COLUMN imports.source_file_name IS
    'Original file name of the uploaded source file.';
COMMENT ON COLUMN imports.source_content_type IS
    'Uploaded source media type: application/epub+zip or application/pdf.';
COMMENT ON COLUMN imports.source_byte_size IS
    'Uploaded source size in bytes, checked against the streamed object.';
COMMENT ON COLUMN imports.source_sha256 IS
    'SHA-256 of the uploaded source file in sha256:<hex> format. The same hash cannot exist in another active import.';
COMMENT ON COLUMN imports.source_object_key IS
    'Object key of the source file in the imports bucket: imports/<import-id>/source/<file-name>.';
COMMENT ON COLUMN imports.root_nanoid IS
    'Stable root content node nanoid assigned when the import is created.';
COMMENT ON COLUMN imports.title IS
    'Work title extracted by the metadata stage.';
COMMENT ON COLUMN imports.title_slug IS
    'Readable slug derived from the title by the metadata stage.';
COMMENT ON COLUMN imports.root_slug IS
    'Final root node slug: <root_nanoid>-<title_slug>.';
COMMENT ON COLUMN imports.state IS
    'pending: queued or waiting for a worker; running: a stage is executing; waiting_confirmation: a readable slug conflict awaits admin confirmation; paused: stopped before a stage or interrupted by break; succeeded: all stages succeeded or skipped; failed: a stage failed.';
COMMENT ON COLUMN imports.pause_at_stage IS
    'Stage before which the pipeline will stop; NULL when no pause was requested.';
COMMENT ON COLUMN imports.toc_review_enabled IS
    'When false, the toc_review stage is created as skipped.';
COMMENT ON COLUMN imports.markdown_clean_enabled IS
    'When false, the markdown_clean stage is created as skipped.';
COMMENT ON COLUMN imports.llm_batch_enabled IS
    'Whether the import uses the Mistral batch mode when batch is enabled.';
COMMENT ON COLUMN imports.break_requested_at IS
    'When set, a running stage stops at its next checkpoint and the import becomes paused; cleared by resume.';
COMMENT ON COLUMN imports.slug_conflict_root_nanoid IS
    'Root nanoid of another active book with the same readable title slug and a different source fingerprint.';
COMMENT ON COLUMN imports.slug_confirmed_at IS
    'When the admin confirmed that the readable slug conflict may continue; NULL after metadata until confirmed.';
COMMENT ON COLUMN imports.root_deleted_at IS
    'When the imported book was deleted; the import, its stages and its cache remain as history.';
COMMENT ON COLUMN imports.last_error IS
    'Last failure message of the import, truncated to 2000 characters.';
COMMENT ON COLUMN imports.created_at IS
    'When the import row was created.';
COMMENT ON COLUMN imports.started_at IS
    'When the first stage started for this import.';
COMMENT ON COLUMN imports.finished_at IS
    'When the import reached succeeded or failed.';

CREATE TABLE import_stages (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    import_id BIGINT NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
    stage TEXT NOT NULL,
    position SMALLINT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    cache_key TEXT,
    artifact_prefix TEXT,
    result JSONB NOT NULL DEFAULT '{}'::jsonb,
    error TEXT,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT import_stages_stage_check CHECK (stage IN (
        'metadata', 'toc_review', 'markdown', 'markdown_clean', 'chunks', 'embeddings', 'index'
    )),
    CONSTRAINT import_stages_position_check CHECK (position BETWEEN 1 AND 7),
    CONSTRAINT import_stages_state_check
        CHECK (state IN ('pending', 'running', 'paused', 'succeeded', 'failed', 'skipped')),
    CONSTRAINT import_stages_import_stage_key UNIQUE (import_id, stage),
    CONSTRAINT import_stages_import_position_key UNIQUE (import_id, position)
);

CREATE INDEX idx_import_stages_import_position
    ON import_stages (import_id, position);

COMMENT ON TABLE import_stages IS
    'One row per pipeline stage for an import. The seven rows are created with the import; disabled stages stay visible as skipped.';
COMMENT ON COLUMN import_stages.import_id IS
    'Import that owns this stage.';
COMMENT ON COLUMN import_stages.stage IS
    'Pipeline stage name.';
COMMENT ON COLUMN import_stages.position IS
    'Stage order from 1 (metadata) to 7 (index).';
COMMENT ON COLUMN import_stages.state IS
    'pending: not started; running: executing; paused: interrupted by break; succeeded: finished; failed: failed; skipped: disabled or without a handler.';
COMMENT ON COLUMN import_stages.cache_key IS
    'Cache key of the stage: hash of the source hash, stage, options and pipeline code version.';
COMMENT ON COLUMN import_stages.artifact_prefix IS
    'Prefix of the stage artifacts in the imports bucket cache.';
COMMENT ON COLUMN import_stages.result IS
    'JSONB summary returned by the stage; artifacts are listed here for the CLI and web interface.';
COMMENT ON COLUMN import_stages.error IS
    'Last failure message of the stage, truncated to 2000 characters.';
COMMENT ON COLUMN import_stages.started_at IS
    'When the current or last attempt of the stage started.';
COMMENT ON COLUMN import_stages.finished_at IS
    'When the stage reached succeeded, failed or skipped.';
COMMENT ON COLUMN import_stages.created_at IS
    'When the stage row was created.';
COMMENT ON COLUMN import_stages.updated_at IS
    'When the stage row last changed.';

-- trigger_import_stages_before_update_set_updated_at() is defined in
-- sqls/functions.sql, which replaces this bootstrap copy on every `pnpm migrate`.
CREATE OR REPLACE FUNCTION trigger_import_stages_before_update_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

CREATE TRIGGER import_stages_set_updated_at
    BEFORE UPDATE ON import_stages
    FOR EACH ROW
    EXECUTE FUNCTION trigger_import_stages_before_update_set_updated_at();

COMMENT ON TRIGGER import_stages_set_updated_at ON import_stages IS
    'Sets import_stages.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';

ALTER TABLE cost_entries
    ADD COLUMN import_id BIGINT REFERENCES imports(id) ON DELETE SET NULL,
    ADD COLUMN stage_id BIGINT REFERENCES import_stages(id) ON DELETE SET NULL;

CREATE INDEX idx_cost_entries_import_created_at
    ON cost_entries (import_id, created_at DESC)
    WHERE import_id IS NOT NULL;

CREATE INDEX idx_cost_entries_stage_id
    ON cost_entries (stage_id)
    WHERE stage_id IS NOT NULL;

COMMENT ON COLUMN cost_entries.import_id IS
    'Import that caused the paid call, when the call belongs to an import; NULL otherwise.';
COMMENT ON COLUMN cost_entries.stage_id IS
    'Import stage that caused the paid call, when the call belongs to a stage; NULL otherwise.';
