-- Anonymous daily activity totals for /stats.
-- One row per day, written by the stats.daily job. No user identifier is stored.

CREATE TABLE site_daily_stats (
    day              DATE    NOT NULL PRIMARY KEY,
    active_users     INTEGER NOT NULL,
    active_users_7d  INTEGER NOT NULL,
    active_users_30d INTEGER NOT NULL,

    CONSTRAINT site_daily_stats_active_users_check
        CHECK (active_users >= 0),
    CONSTRAINT site_daily_stats_active_users_7d_check
        CHECK (active_users_7d >= active_users),
    CONSTRAINT site_daily_stats_active_users_30d_check
        CHECK (active_users_30d >= active_users_7d)
);

COMMENT ON TABLE site_daily_stats IS
    'Anonymous daily totals of active accounts, written by the stats.daily job. One row holds the accounts seen on that day (Europe/Paris), on the 7 days ending that day, and on the 30 days ending that day. No user identifier is stored.';

COMMENT ON COLUMN site_daily_stats.day IS
    'Calendar day in Europe/Paris, not UTC.';

COMMENT ON COLUMN site_daily_stats.active_users IS
    'Number of active accounts seen on that day.';

COMMENT ON COLUMN site_daily_stats.active_users_7d IS
    'Number of active accounts seen on the 7 days ending on that day.';

COMMENT ON COLUMN site_daily_stats.active_users_30d IS
    'Number of active accounts seen on the 30 days ending on that day.';
