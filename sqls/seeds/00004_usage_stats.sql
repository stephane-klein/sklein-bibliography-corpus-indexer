-- Development only: fake search, MCP, document access and reading counters for /stats.
-- Also creates 60 fake accounts so per-user deciles have enough active accounts.

INSERT INTO users (
    id,
    email,
    display_name,
    is_active,
    invitation_quota,
    is_admin,
    created_at
)
SELECT
    'usage-seed-' || lpad(g.i::text, 2, '0'),
    'usage-seed-' || lpad(g.i::text, 2, '0') || '@example.com',
    'Usage Seed ' || lpad(g.i::text, 2, '0'),
    true,
    0,
    false,
    now() - (g.i * 3) * interval '1 day'
FROM generate_series(1, 60) AS g(i)
ON CONFLICT (id) DO UPDATE SET created_at = EXCLUDED.created_at;

WITH days AS (
    SELECT
        (now() AT TIME ZONE 'Europe/Paris')::date - g.i AS day,
        g.i
    FROM generate_series(0, 89) AS g(i)
),
samples AS (
    SELECT g.s AS sample
    FROM generate_series(0, 19) AS g(s)
)
INSERT INTO documents_search_events (
    created_at,
    user_id,
    mode,
    filter_authors,
    filter_title,
    filter_kind,
    content_scope,
    result_count,
    duration_ms
)
SELECT
    LEAST(
        now(),
        (d.day::timestamp AT TIME ZONE 'Europe/Paris')
        + interval '8 hours'
        + ((s.sample * 47 + d.i * 11) % 720) * interval '1 minute'
    ),
    (
        SELECT u.id
          FROM users u
         WHERE u.id = 'usage-seed-'
            || lpad((
                CASE
                    WHEN ((d.i * 20 + s.sample) % 120) < 50 THEN ((d.i * 20 + s.sample) % 120) + 1
                    ELSE (((d.i * 20 + s.sample) % 120) - 50) % 5 + 1
                END
            )::text, 2, '0')
    ),
    CASE s.sample % 3
        WHEN 0 THEN 'keywords'
        WHEN 1 THEN 'semantic'
        ELSE 'filters'
    END,
    (s.sample + d.i) % 4 = 0,
    (s.sample + d.i) % 5 = 0,
    (s.sample + d.i) % 6 = 0,
    CASE s.sample % 3
        WHEN 0 THEN 'all'
        WHEN 1 THEN 'sources'
        ELSE 'derivatives'
    END,
    CASE (d.i + s.sample) % 6
        WHEN 0 THEN 0
        WHEN 1 THEN 2
        WHEN 2 THEN 6
        WHEN 3 THEN 15
        WHEN 4 THEN 24
        ELSE 0
    END,
    60 + ((d.i * 17 + s.sample * 23) % 280)
FROM days d
CROSS JOIN samples s
WHERE NOT EXISTS (
    SELECT 1
      FROM documents_search_events
     WHERE user_id IS NOT NULL
);

WITH days AS (
    SELECT
        (now() AT TIME ZONE 'Europe/Paris')::date - g.i AS day,
        g.i
    FROM generate_series(0, 89) AS g(i)
),
samples AS (
    SELECT g.s AS sample
    FROM generate_series(0, 19) AS g(s)
),
base AS (
    SELECT
        d.i AS day_offset,
        d.day,
        s.sample,
        (
            SELECT u.id
              FROM users u
             WHERE u.id = 'usage-seed-'
                || lpad((
                    CASE
                        WHEN ((d.i * 20 + s.sample) % 120) < 50 THEN ((d.i * 20 + s.sample) % 120) + 1
                        ELSE (((d.i * 20 + s.sample) % 120) - 50) % 5 + 1
                    END
                )::text, 2, '0')
        ) AS user_id,
        CASE (d.i + s.sample) % 5
            WHEN 0 THEN 'semanticSearch'
            WHEN 1 THEN 'semanticSearch'
            WHEN 2 THEN 'readOnlySqlQuery'
            WHEN 3 THEN 'readDocument'
            ELSE 'listCollections'
        END AS tool_name,
        80 + ((d.i * 29 + s.sample * 41) % 650) AS duration_ms,
        (d.i * 3 + s.sample) % 11 = 0 AS failed,
        (d.i + s.sample) % 17 = 0 AS truncated,
        CASE (d.i + s.sample) % 4
            WHEN 0 THEN 0
            WHEN 1 THEN 4
            WHEN 2 THEN 12
            ELSE 0
        END AS result_count
    FROM days d
    CROSS JOIN samples s
),
calls AS (
    SELECT
        *,
        CASE WHEN tool_name = 'semanticSearch' THEN 1 ELSE 0 END AS vectorize_calls,
        CASE
            WHEN tool_name = 'semanticSearch' AND day_offset % 3 = 0 THEN 1
            ELSE 0
        END AS vectorize_cache_hits,
        CASE WHEN tool_name = 'semanticSearch' THEN 120 + sample * 80 ELSE 0 END AS embedding_tokens,
        CASE
            WHEN tool_name = 'semanticSearch' THEN round((0.000011 * (120 + sample * 80))::numeric, 8)
            ELSE 0
        END AS embedding_cost_usd
    FROM base
)
INSERT INTO mcp_access_log (
    created_at,
    tool_name,
    user_id,
    query,
    success,
    error_stage,
    duration_ms,
    vectorize_calls,
    vectorize_cache_hits,
    embedding_tokens,
    embedding_cost_usd,
    result_count,
    truncated
)
SELECT
    LEAST(
        now(),
        (calls.day::timestamp AT TIME ZONE 'Europe/Paris')
        + interval '9 hours'
        + ((calls.sample * 53 + calls.day_offset * 19) % 720) * interval '1 minute'
    ),
    calls.tool_name,
    calls.user_id,
    'seed query',
    NOT calls.failed,
    CASE
        WHEN calls.failed THEN CASE calls.sample % 2 WHEN 0 THEN 'validation' ELSE 'database' END
        ELSE NULL
    END,
    calls.duration_ms,
    calls.vectorize_calls,
    calls.vectorize_cache_hits,
    calls.embedding_tokens,
    calls.embedding_cost_usd,
    calls.result_count,
    calls.truncated
FROM calls
WHERE NOT EXISTS (SELECT 1 FROM mcp_access_log);

WITH days AS (
    SELECT
        (now() AT TIME ZONE 'Europe/Paris')::date - g.i AS day,
        g.i
    FROM generate_series(0, 89) AS g(i)
),
existing_nodes AS (
    SELECT
        slug,
        (row_number() OVER (ORDER BY id))::integer AS position
    FROM hierarchical_content_nodes
    ORDER BY id
    LIMIT 8
),
fallback_nodes AS (
    SELECT
        'seed-document-' || g.i AS slug,
        g.i AS position
    FROM generate_series(1, 8) AS g(i)
    WHERE NOT EXISTS (SELECT 1 FROM existing_nodes)
),
nodes AS (
    SELECT slug, position FROM existing_nodes
    UNION ALL
    SELECT slug, position FROM fallback_nodes
),
counts AS (
    SELECT
        n.slug AS node_slug,
        d.day,
        'page'::text AS channel,
        (1 + ((d.i * 3 + n.position * 5) % 9))::integer AS access_count
    FROM nodes n
    CROSS JOIN days d
    UNION ALL
    SELECT n.slug, d.day, 'markdown', 1
    FROM nodes n
    CROSS JOIN days d
    WHERE (d.i + n.position) % 7 = 0
    UNION ALL
    SELECT n.slug, d.day, 'source_file', 1 + ((d.i + n.position) % 2)
    FROM nodes n
    CROSS JOIN days d
    WHERE n.position <= 3
      AND (d.i + n.position) % 5 = 0
    UNION ALL
    SELECT n.slug, d.day, 'opds', 1
    FROM nodes n
    CROSS JOIN days d
    WHERE n.position <= 2
      AND (d.i + n.position) % 9 = 0
)
INSERT INTO document_access_daily_stats (
    node_slug,
    day,
    channel,
    access_count
)
SELECT
    node_slug,
    day,
    channel,
    access_count
FROM counts
ON CONFLICT (node_slug, day, channel) DO NOTHING;

WITH days AS (
    SELECT
        (now() AT TIME ZONE 'Europe/Paris')::date - g.i AS day,
        g.i
    FROM generate_series(0, 89) AS g(i)
),
existing_nodes AS (
    SELECT
        slug,
        (row_number() OVER (ORDER BY id))::integer AS position
    FROM hierarchical_content_nodes
    ORDER BY id
    LIMIT 5
),
fallback_nodes AS (
    SELECT
        'seed-document-' || g.i AS slug,
        g.i AS position
    FROM generate_series(1, 5) AS g(i)
    WHERE NOT EXISTS (SELECT 1 FROM existing_nodes)
),
nodes AS (
    SELECT slug, position FROM existing_nodes
    UNION ALL
    SELECT slug, position FROM fallback_nodes
),
reading AS (
    SELECT
        n.slug AS node_slug,
        d.day,
        (180 + ((d.i * 47 + n.position * 61) % 600))::integer AS read_seconds,
        (1 + ((d.i + n.position) % 3))::integer AS reading_sessions
    FROM nodes n
    CROSS JOIN days d
    WHERE (d.i + n.position) % 2 = 0
)
INSERT INTO document_reading_daily_stats (
    node_slug,
    day,
    read_seconds,
    reading_sessions
)
SELECT
    node_slug,
    day,
    read_seconds,
    reading_sessions
FROM reading
ON CONFLICT (node_slug, day) DO NOTHING;

WITH days AS (
    SELECT
        (now() AT TIME ZONE 'Europe/Paris')::date - g.i AS day,
        g.i
    FROM generate_series(0, 89) AS g(i)
),
readers AS (
    SELECT
        id AS user_id,
        (row_number() OVER (ORDER BY id))::integer AS position
    FROM users
    WHERE id LIKE 'usage-seed-%'
),
counts AS (
    SELECT
        r.user_id,
        d.day,
        'page'::text AS channel,
        (1 + (400 / (r.position + 1)) + ((d.i + r.position) % 3))::integer AS access_count
    FROM readers r
    CROSS JOIN days d
    UNION ALL
    SELECT r.user_id, d.day, 'markdown', 1
    FROM readers r
    CROSS JOIN days d
    WHERE (d.i + r.position) % 9 = 0
    UNION ALL
    SELECT r.user_id, d.day, 'source_file', 1
    FROM readers r
    CROSS JOIN days d
    WHERE r.position <= 20
      AND (d.i + r.position) % 11 = 0
    UNION ALL
    SELECT r.user_id, d.day, 'opds', 1
    FROM readers r
    CROSS JOIN days d
    WHERE r.position <= 10
      AND (d.i + r.position) % 17 = 0
)
INSERT INTO user_document_access_daily_stats (
    user_id,
    day,
    channel,
    access_count
)
SELECT
    user_id,
    day,
    channel,
    access_count
FROM counts
ON CONFLICT (user_id, day, channel) DO NOTHING;

WITH days AS (
    SELECT
        (now() AT TIME ZONE 'Europe/Paris')::date - g.i AS day,
        g.i
    FROM generate_series(0, 89) AS g(i)
),
readers AS (
    SELECT
        id AS user_id,
        (row_number() OVER (ORDER BY id))::integer AS position
    FROM users
    WHERE id LIKE 'usage-seed-%'
),
reading AS (
    SELECT
        r.user_id,
        d.day,
        (120 + (5000 / (r.position + 1)) + ((d.i + r.position) % 7) * 30)::integer AS read_seconds,
        (1 + ((d.i + r.position) % 3))::integer AS reading_sessions
    FROM readers r
    CROSS JOIN days d
    WHERE (d.i + r.position) % 2 = 0
)
INSERT INTO user_document_reading_daily_stats (
    user_id,
    day,
    read_seconds,
    reading_sessions
)
SELECT
    user_id,
    day,
    read_seconds,
    reading_sessions
FROM reading
ON CONFLICT (user_id, day) DO NOTHING;
