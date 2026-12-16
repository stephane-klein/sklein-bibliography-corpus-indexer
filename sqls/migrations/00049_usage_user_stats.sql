-- Per-user usage counters used to compute anonymous deciles on /stats.
-- Attribution happens only when the usage_visibility consent is detailed.

ALTER TABLE documents_search_events
    ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX idx_documents_search_events_user_created_at
    ON documents_search_events (user_id, created_at DESC)
    WHERE user_id IS NOT NULL;

COMMENT ON COLUMN documents_search_events.user_id IS
    'Account when the user shares usage details with usage_visibility = detailed. NULL for anonymous rows. ON DELETE SET NULL keeps the anonymous counter after account deletion.';

CREATE TABLE user_document_access_daily_stats (
    user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day          DATE    NOT NULL,
    channel      TEXT    NOT NULL,
    access_count INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (user_id, day, channel),

    CONSTRAINT user_document_access_daily_stats_channel_check
        CHECK (channel IN ('page', 'markdown', 'source_file', 'opds')),
    CONSTRAINT user_document_access_daily_stats_access_count_check
        CHECK (access_count > 0)
);

CREATE INDEX idx_user_document_access_daily_stats_day
    ON user_document_access_daily_stats (day);

COMMENT ON TABLE user_document_access_daily_stats IS
    'Per-user daily document access counters, written only when usage_visibility consent is detailed. No document slug or title is stored. Rows are deleted with the account.';

CREATE TABLE user_document_reading_daily_stats (
    user_id          TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day              DATE    NOT NULL,
    read_seconds     INTEGER NOT NULL DEFAULT 0,
    reading_sessions INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (user_id, day),

    CONSTRAINT user_document_reading_daily_stats_read_seconds_check
        CHECK (read_seconds >= 0),
    CONSTRAINT user_document_reading_daily_stats_reading_sessions_check
        CHECK (reading_sessions >= 0)
);

CREATE INDEX idx_user_document_reading_daily_stats_day
    ON user_document_reading_daily_stats (day);

COMMENT ON TABLE user_document_reading_daily_stats IS
    'Per-user daily reading time counters, written only when usage_visibility consent is detailed. No document slug or title is stored. Rows are deleted with the account.';

-- trigger_consent_answers_after_insert_prune_usage() is defined in
-- sqls/functions.sql, which replaces this bootstrap copy on every `pnpm migrate`.
CREATE OR REPLACE FUNCTION trigger_consent_answers_after_insert_prune_usage()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.statement_id = 'usage_visibility' AND NEW.kind = 'single_choice'
       AND NEW.option_id IS DISTINCT FROM 'detailed' THEN
        DELETE FROM user_document_access_daily_stats WHERE user_id = NEW.user_id;
        DELETE FROM user_document_reading_daily_stats WHERE user_id = NEW.user_id;
        UPDATE documents_search_events SET user_id = NULL WHERE user_id = NEW.user_id;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER consent_answers_prune_usage
AFTER INSERT ON consent_answers
FOR EACH ROW
EXECUTE FUNCTION trigger_consent_answers_after_insert_prune_usage();

COMMENT ON TRIGGER consent_answers_prune_usage ON consent_answers IS
    'Deletes per-user usage counters and anonymizes search events when a usage_visibility answer is not detailed.';

COMMENT ON FUNCTION trigger_consent_answers_after_insert_prune_usage()
    IS 'Prunes user_document_access_daily_stats and user_document_reading_daily_stats and anonymizes documents_search_events when usage_visibility is withdrawn.';
