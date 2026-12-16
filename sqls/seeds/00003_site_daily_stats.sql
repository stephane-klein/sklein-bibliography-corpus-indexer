-- Development only: fake daily active totals for /stats.
-- Generates 180 days ending yesterday from the current number of active accounts.
WITH max_users AS (
    SELECT GREATEST((SELECT count(*) FROM users WHERE is_active), 1) AS n
),
days AS (
    SELECT
        ((now() AT TIME ZONE 'Europe/Paris')::date - g.i)::date AS day,
        g.i
    FROM generate_series(1, 180) AS g(i)
),
active AS (
    SELECT
        d.day,
        m.n,
        1 + ((d.i * 7 + (d.i % 4)) % m.n) AS active_users,
        1 + ((d.i * 7 + (d.i % 4)) % m.n) + 1 + (d.i % 2) AS active_users_candidate
    FROM days d
    CROSS JOIN max_users m
)
INSERT INTO site_daily_stats (
    day,
    active_users,
    active_users_7d,
    active_users_30d
)
SELECT
    day,
    active_users,
    LEAST(n, active_users_candidate) AS active_users_7d,
    LEAST(n, active_users_candidate + 1) AS active_users_30d
FROM active
WHERE NOT EXISTS (SELECT 1 FROM site_daily_stats)
ON CONFLICT (day) DO NOTHING;
