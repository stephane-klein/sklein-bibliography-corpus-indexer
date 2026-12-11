-- Consent collection.
--
-- The declarations live in a YAML file synced into consent_config_versions.
-- The latest row is the current configuration; the older rows are the exact
-- history an auditor needs. consent_answers is the append-only proof of what a
-- user accepted. user_activity and consent_activity hold the minimal state of
-- the grace rules: the last activity and the connection counter.

CREATE TABLE consent_config_versions (
    id          BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    revision    TIMESTAMP WITH TIME ZONE NOT NULL,
    fingerprint TEXT                     NOT NULL,
    document    JSONB                    NOT NULL,
    applied_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    CONSTRAINT consent_config_versions_fingerprint_check
        CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    CONSTRAINT consent_config_versions_document_check
        CHECK (jsonb_typeof(document) = 'object')
);

CREATE INDEX idx_consent_config_versions_latest
    ON consent_config_versions (id DESC);

COMMENT ON TABLE consent_config_versions IS
    'Append-only consent configuration history. The latest row is the current configuration; older rows keep the exact document an answer can reference.';

COMMENT ON COLUMN consent_config_versions.revision IS
    'Human label of the configuration: the YAML revision when provided, otherwise the sync time. The grace uses applied_at and each consent availableAt, not this column.';

COMMENT ON COLUMN consent_config_versions.fingerprint IS
    'SHA-256 of the configuration content (system settings and consent policies), excluding the revision and the runtime availableAt. The latest row decides the current configuration; a retry of the same content inserts nothing.';

COMMENT ON COLUMN consent_config_versions.document IS
    'The parsed configuration: system settings, consents, content fingerprints, policies and each consent availableAt.';

COMMENT ON COLUMN consent_config_versions.applied_at IS
    'Time the configuration reached the database. The first row containing an id and version gives that version its availableAt.';

CREATE OR REPLACE FUNCTION trigger_consent_config_versions_after_insert_notify()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_notify('consent_config_changed', NEW.fingerprint);
    RETURN NEW;
END;
$$;

CREATE TRIGGER consent_config_versions_notify
AFTER INSERT ON consent_config_versions
FOR EACH ROW
EXECUTE FUNCTION trigger_consent_config_versions_after_insert_notify();

COMMENT ON TRIGGER consent_config_versions_notify ON consent_config_versions IS
    'Sends pg_notify on consent_config_changed so every application instance reloads the configuration.';

CREATE TABLE consent_answers (
    id                    BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id               TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    statement_id          TEXT                     NOT NULL,
    statement_version     INTEGER                  NOT NULL,
    statement_fingerprint TEXT                     NOT NULL,
    config_revision       TIMESTAMP WITH TIME ZONE NOT NULL,
    kind                  TEXT                     NOT NULL,
    accepted              BOOLEAN,
    option_id             TEXT,
    answered_at           TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    CONSTRAINT consent_answers_statement_id_check
        CHECK (statement_id ~ '^[a-z][a-z0-9_]{0,63}$'),
    CONSTRAINT consent_answers_version_check
        CHECK (statement_version >= 1),
    CONSTRAINT consent_answers_fingerprint_check
        CHECK (statement_fingerprint ~ '^[0-9a-f]{64}$'),
    CONSTRAINT consent_answers_kind_check
        CHECK (kind IN ('boolean', 'single_choice')),
    CONSTRAINT consent_answers_shape_check
        CHECK (
            (kind = 'boolean' AND accepted IS NOT NULL AND option_id IS NULL)
            OR (
                kind = 'single_choice'
                AND accepted IS NULL
                AND option_id IS NOT NULL
                AND BTRIM(option_id) <> ''
            )
        )
);

CREATE INDEX idx_consent_answers_user_statement
    ON consent_answers (user_id, statement_id, answered_at DESC, id DESC);

COMMENT ON TABLE consent_answers IS
    'Append-only consent proof. A change of mind inserts a new row; the current answer is the latest row per statement. The text itself stays in consent_config_versions.';

COMMENT ON COLUMN consent_answers.statement_version IS
    'Version read by the user. Only this value decides whether the answer is current; the content fingerprint and the config revision are audit data.';

COMMENT ON COLUMN consent_answers.statement_fingerprint IS
    'SHA-256 of the question content (title, description, document, options, kind) at answer time. It ties the answer to the exact text in consent_config_versions.';

COMMENT ON COLUMN consent_answers.config_revision IS
    'Revision of the configuration current when the user answered. Audit data; the grace uses applied_at and availableAt.';

CREATE TABLE user_activity (
    user_id      TEXT                     NOT NULL PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_seen_at TIMESTAMP WITH TIME ZONE NOT NULL
);

COMMENT ON TABLE user_activity IS
    'One row per user: the last authenticated activity. It is the only activity state stored; there is no event history. The row is written at most once per activity throttle.';

CREATE TABLE consent_activity (
    user_id            TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    consent_id         TEXT                     NOT NULL,
    consent_version    INTEGER                  NOT NULL,
    connection_count   INTEGER                  NOT NULL DEFAULT 0,
    last_connection_at TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY (user_id, consent_id, consent_version),

    CONSTRAINT consent_activity_consent_id_check
        CHECK (consent_id ~ '^[a-z][a-z0-9_]{0,63}$'),
    CONSTRAINT consent_activity_version_check
        CHECK (consent_version >= 1),
    CONSTRAINT consent_activity_count_check
        CHECK (connection_count >= 0)
);

CREATE INDEX idx_consent_activity_form
    ON consent_activity (consent_id, consent_version);

COMMENT ON TABLE consent_activity IS
    'Connection counter per user, consent and version for a grace based on connections. Only the current version is kept; sync_consent_config deletes orphan rows.';

COMMENT ON COLUMN consent_activity.connection_count IS
    'Connections counted since the consent version became available. A new connection after the inactivity gap increments it. The threshold allows N grace connections; the next one makes the consent mandatory.';
