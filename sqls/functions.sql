-- Stored functions, reloaded on every `pnpm migrate`.
--
-- This file MUST stay idempotent. Prefer `CREATE OR REPLACE FUNCTION`. Use
-- `DROP FUNCTION IF EXISTS` only when the signature changes: a function
-- referenced by a column `DEFAULT` cannot be dropped while the default depends
-- on it.
--
-- A migration that drops or renames a table used by a function here must ship
-- the matching update of this file, otherwise the next `pnpm migrate` fails
-- loudly here.
--
-- `DROP FUNCTION IF EXISTS` statements emit "does not exist, skipping" NOTICEs,
-- which the pino `onnotice` hook logs at debug. Wrap them in
-- `SET LOCAL client_min_messages = warning` ... `= notice` when they would emit
-- NOTICEs. `CREATE OR REPLACE` does not emit that NOTICE.
--
-- The template below is an example. The real functions follow it.
--
-- SET LOCAL client_min_messages = warning;
--
-- DROP FUNCTION IF EXISTS count_users();
--
-- SET LOCAL client_min_messages = notice;
--
-- CREATE FUNCTION count_users() RETURNS bigint
-- LANGUAGE sql
-- AS $$
--     SELECT count(*) FROM users;
-- $$;
--
-- COMMENT ON FUNCTION count_users() IS 'Example function — returns the number of rows in users.';

-- IMMUTABLE wrapper around unaccent() for the trigram GIN indexes on
-- hierarchical_content_nodes (title, authors). PostgreSQL only accepts
-- IMMUTABLE expressions in an index, and unaccent() is STABLE. The search query
-- also calls it so both sides of the comparison are normalised the same way.
CREATE OR REPLACE FUNCTION immutable_unaccent(input_text TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
SET search_path FROM CURRENT
RETURN unaccent(input_text);

-- array_to_string() is STABLE, and PostgreSQL rejects an index expression that
-- calls any non-IMMUTABLE function. This wrapper joins authors with spaces for
-- the trigram index on hierarchical_content_nodes.
CREATE OR REPLACE FUNCTION immutable_authors_text(authors TEXT[]) RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
RETURN array_to_string(authors, ' ');

-- `nanoid` columns use this function as a DEFAULT, so do not DROP it.
-- `CREATE OR REPLACE` keeps the dependency intact.
CREATE OR REPLACE FUNCTION generate_nanoid(
    size INT DEFAULT 10,
    alphabet TEXT DEFAULT '0123456789abcdefghijklmnopqrstuvwxyz'
)
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
AS $$
DECLARE
    id_builder     TEXT := '';
    bytes          BYTEA;
    alphabet_index INT;
    mask           INT;
    step           INT;
BEGIN
    IF size IS NULL OR size < 1 THEN
        RAISE EXCEPTION 'size must be a positive integer';
    END IF;

    IF alphabet IS NULL OR LENGTH(alphabet) < 2 THEN
        RAISE EXCEPTION 'alphabet must contain at least two characters';
    END IF;

    mask := (2 << FLOOR(LOG(2, LENGTH(alphabet) - 1))::INT) - 1;
    step := CEIL(1.6 * mask * size / LENGTH(alphabet))::INT;

    WHILE TRUE LOOP
        bytes := gen_random_bytes(step);

        FOR i IN 0 .. step - 1 LOOP
            alphabet_index := GET_BYTE(bytes, i) & mask;

            IF alphabet_index < LENGTH(alphabet) THEN
                id_builder := id_builder || SUBSTR(alphabet, alphabet_index + 1, 1);

                IF LENGTH(id_builder) = size THEN
                    RETURN id_builder;
                END IF;
            END IF;
        END LOOP;
    END LOOP;
END;
$$;

COMMENT ON FUNCTION generate_nanoid(INT, TEXT)
    IS 'Generates a nanoid from cryptographically secure random bytes.';

-- Serves one /mcp/log render in a single round-trip. The `page` CTE uses
-- idx_mcp_access_log_user_created_at for the user filter, the created_at order
-- and the LIMIT/OFFSET. The two optional date bounds are folded away by the
-- planner because these calls go through sql.unsafe(), which sends an unnamed
-- statement planned with the real values.
--
-- The JSON contract: {rows, total, totals}. Rows carry `id` as text (bigint) and
-- `created_at` as an ISO 8601 UTC string, so the browser can call new Date() on
-- it without depending on the server's DateStyle.
CREATE OR REPLACE FUNCTION get_mcp_access_log_page_data(
    _user_id TEXT,
    _from    DATE,
    _to      DATE,
    _limit   INTEGER,
    _offset  INTEGER
) RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH page AS (
        SELECT l.id,
               l.created_at,
               l.tool_name,
               l.token_id,
               t.name AS token_name,
               l.client_name,
               l.client_version,
               l.client_session_id,
               l.ip,
               l.purpose,
               l.query,
               l.tool_arguments,
               l.success,
               l.error_stage,
               l.duration_ms,
               l.embedding_ms,
               l.embedding_model,
               l.vectorize_calls,
               l.vectorize_cache_hits,
               l.embedding_tokens,
               l.embedding_cost_usd::float8 AS embedding_cost_usd,
               l.input_chars,
               l.output_chars,
               l.result_count,
               l.result_total,
               l.result_meta,
               l.truncated
          FROM mcp_access_log l
          LEFT JOIN api_tokens t ON t.id = l.token_id
         WHERE l.user_id = _user_id
           AND (_from IS NULL OR l.created_at >= _from)
           AND (_to IS NULL OR l.created_at < _to + 1)
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT _limit OFFSET _offset
    ),
    totals AS (
        SELECT count(*)::int AS total,
               coalesce(sum(l.vectorize_calls), 0)::int AS vectorize_calls,
               coalesce(sum(l.vectorize_cache_hits), 0)::int AS vectorize_cache_hits,
               coalesce(sum(l.embedding_tokens), 0)::int AS embedding_tokens,
               coalesce(sum(l.embedding_cost_usd), 0)::float8 AS embedding_cost_usd
          FROM mcp_access_log l
         WHERE l.user_id = _user_id
           AND (_from IS NULL OR l.created_at >= _from)
           AND (_to IS NULL OR l.created_at < _to + 1)
    )
    SELECT jsonb_build_object(
        'rows', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', id::text,
                'created_at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'tool_name', tool_name,
                'token_id', token_id,
                'token_name', token_name,
                'client_name', client_name,
                'client_version', client_version,
                'client_session_id', client_session_id,
                'ip', ip,
                'purpose', purpose,
                'query', query,
                'tool_arguments', tool_arguments,
                'success', success,
                'error_stage', error_stage,
                'duration_ms', duration_ms,
                'embedding_ms', embedding_ms,
                'embedding_model', embedding_model,
                'vectorize_calls', vectorize_calls,
                'vectorize_cache_hits', vectorize_cache_hits,
                'embedding_tokens', embedding_tokens,
                'embedding_cost_usd', embedding_cost_usd,
                'input_chars', input_chars,
                'output_chars', output_chars,
                'result_count', result_count,
                'result_total', result_total,
                'result_meta', result_meta,
                'truncated', truncated
            ) ORDER BY created_at DESC, id DESC)
            FROM page
        ), '[]'::jsonb),
        'total', (SELECT total FROM totals),
        'totals', (
            SELECT jsonb_build_object(
                'vectorize_calls', vectorize_calls,
                'vectorize_cache_hits', vectorize_cache_hits,
                'embedding_tokens', embedding_tokens,
                'embedding_cost_usd', embedding_cost_usd
            )
            FROM totals
        )
    );
$$;

COMMENT ON FUNCTION get_mcp_access_log_page_data(TEXT, DATE, DATE, INTEGER, INTEGER)
    IS 'Returns one MCP access log page and its totals as one JSONB document: {rows, total, totals}. Rows carry a text id and an ISO 8601 UTC created_at.';
