-- Activity audit.
--
-- activity_visits and activity_presence exist only for accounts at the precise
-- consent level. activity_days stores the daily summary for the precise and
-- daily levels. activity_admin_views records administrator consultations and is
-- shown to the target user.
--
-- There is no automatic purge for now: rows stay until the account is deleted
-- or the consent level is lowered. The trigger deletes detailed rows that a
-- new access_visibility answer no longer allows.

COMMENT ON TABLE user_activity IS
    'One row per user: the last authenticated activity, used by the activity throttle and the connection grace counters. Consent-gated presence history lives in activity_visits, activity_presence and activity_days. The row is written at most once per activity throttle.';

ALTER TABLE user_activity
    ADD COLUMN last_browser_at TIMESTAMP WITH TIME ZONE;

COMMENT ON COLUMN user_activity.last_browser_at IS
    'Last activity sample from a browser session; NULL when activity only came from API tokens. Used as the browser activity throttle so API traffic does not hide browser presence.';

CREATE TABLE activity_visits (
    id           BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      TEXT                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    started_at   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

    CONSTRAINT activity_visits_order_check
        CHECK (last_seen_at >= started_at)
);

CREATE INDEX idx_activity_visits_user_last_seen
    ON activity_visits (user_id, last_seen_at DESC);

CREATE INDEX idx_activity_visits_started_at
    ON activity_visits (started_at DESC);

COMMENT ON TABLE activity_visits IS
    'Presence visits for accounts at the precise consent level. A visit is a run of activity without a gap longer than 30 minutes. There is no automatic purge for now; rows are deleted when the account is deleted or the consent is lowered.';

COMMENT ON COLUMN activity_visits.started_at IS
    'First activity sample of the visit. Estimated to the activity throttle (5 minutes by default).';

COMMENT ON COLUMN activity_visits.last_seen_at IS
    'Latest activity sample of the visit. The visit duration is last_seen_at - started_at.';

CREATE TABLE activity_presence (
    visit_id     BIGINT                   NOT NULL REFERENCES activity_visits(id) ON DELETE CASCADE,
    bucket_start TIMESTAMP WITH TIME ZONE NOT NULL,

    PRIMARY KEY (visit_id, bucket_start),

    CONSTRAINT activity_presence_bucket_check
        CHECK (bucket_start = to_timestamp(floor(extract(epoch FROM bucket_start) / 900) * 900))
);

CREATE INDEX idx_activity_presence_bucket_start
    ON activity_presence (bucket_start);

COMMENT ON TABLE activity_presence IS
    '15-minute presence buckets of a precise visit. A bucket records that at least one activity sample fell in the slot; it is not a measure of continuous activity. Deleted with its visit.';

CREATE TABLE activity_days (
    user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day         DATE    NOT NULL,
    visit_count INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (user_id, day),

    CONSTRAINT activity_days_visit_count_check
        CHECK (visit_count >= 1)
);

CREATE INDEX idx_activity_days_day
    ON activity_days (day);

COMMENT ON TABLE activity_days IS
    'Daily active summary kept for accounts at the precise and daily consent levels. A row means the account was active on that day. Days are cut in Europe/Paris. Kept until the account is deleted or the consent is withdrawn.';

COMMENT ON COLUMN activity_days.day IS
    'Calendar day in Europe/Paris, not UTC.';

COMMENT ON COLUMN activity_days.visit_count IS
    'Number of visits started on that day. An active day that only continues a visit from the previous day gets a count of 1. No duration is stored at the daily level.';

CREATE TABLE activity_admin_views (
    admin_user_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_user_id TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    viewed_on      DATE    NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Europe/Paris')::DATE),
    view_count     INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (admin_user_id, target_user_id, viewed_on),

    CONSTRAINT activity_admin_views_count_check
        CHECK (view_count >= 1),
    CONSTRAINT activity_admin_views_distinct_check
        CHECK (admin_user_id <> target_user_id)
);

CREATE INDEX idx_activity_admin_views_target
    ON activity_admin_views (target_user_id, viewed_on DESC);

COMMENT ON TABLE activity_admin_views IS
    'Administrator consultations of a user activity page, grouped by day. Exposed to the target user on /my/activity. Kept until the account is deleted.';

COMMENT ON COLUMN activity_admin_views.view_count IS
    'Number of times the administrator opened the target activity page on that day.';

CREATE OR REPLACE FUNCTION trigger_consent_answers_after_insert_prune_activity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.statement_id = 'access_visibility' AND NEW.kind = 'single_choice' THEN
        IF NEW.option_id = 'none' THEN
            DELETE FROM activity_visits WHERE user_id = NEW.user_id;
            DELETE FROM activity_days WHERE user_id = NEW.user_id;
        ELSIF NEW.option_id IS DISTINCT FROM 'precise' THEN
            DELETE FROM activity_visits WHERE user_id = NEW.user_id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER consent_answers_prune_activity
AFTER INSERT ON consent_answers
FOR EACH ROW
EXECUTE FUNCTION trigger_consent_answers_after_insert_prune_activity();

COMMENT ON TRIGGER consent_answers_prune_activity ON consent_answers IS
    'Deletes activity rows that the new access_visibility answer no longer allows: a downgrade to daily removes visits and presence; a withdrawal removes visits, presence and days.';

COMMENT ON FUNCTION trigger_consent_answers_after_insert_prune_activity()
    IS 'Prunes activity_visits, activity_presence and activity_days when an access_visibility answer is lowered or withdrawn.';
