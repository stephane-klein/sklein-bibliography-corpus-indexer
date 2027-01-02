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

-- Sets users.updated_at on every UPDATE, so a caller cannot forget it. The
-- trigger is created by a migration; this definition is reloaded on every
-- `pnpm migrate`.
CREATE OR REPLACE FUNCTION trigger_users_before_update_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

-- Sets collections.updated_at on every UPDATE. The trigger is created by
-- migration 00030; this definition is reloaded on every `pnpm migrate`.
CREATE OR REPLACE FUNCTION trigger_collections_before_update_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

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

-- Serves the /oauth/authorize consent render in one round-trip. The client row
-- is needed to validate the redirect URI; the grant row tells the page whether
-- the user already granted the same scopes.
CREATE OR REPLACE FUNCTION get_oauth_authorize_page_data(
    _client_id TEXT,
    _user_id   TEXT,
    _resource  TEXT
) RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH client AS (
        SELECT id,
               name,
               redirect_uris,
               token_endpoint_auth_method,
               grant_types
          FROM oauth_clients
         WHERE id = _client_id
    ),
    active_grant AS (
        SELECT id,
               scopes,
               created_at
          FROM oauth_grants
         WHERE user_id = _user_id
           AND client_id = _client_id
           AND resource = _resource
           AND revoked_at IS NULL
         LIMIT 1
    )
    SELECT jsonb_build_object(
        'client', (
            SELECT jsonb_build_object(
                'id', id,
                'name', name,
                'redirect_uris', redirect_uris,
                'token_endpoint_auth_method', token_endpoint_auth_method,
                'grant_types', grant_types
            )
            FROM client
        ),
        'grant', (
            SELECT jsonb_build_object(
                'id', id,
                'scopes', scopes,
                'created_at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            )
            FROM active_grant
        )
    );
$$;

COMMENT ON FUNCTION get_oauth_authorize_page_data(TEXT, TEXT, TEXT)
    IS 'Returns the /oauth/authorize page as one JSONB document: the registered client and the user''s active grant for that client and resource.';

-- Creates or refreshes the active grant and inserts the short-lived
-- authorization code in one statement, so the consent decision and the code
-- commit together. A revoked grant does not conflict with the partial unique
-- index, so a new authorization creates a new row.
CREATE OR REPLACE FUNCTION create_oauth_authorization_code(
    _code_id       TEXT,
    _code_hash     TEXT,
    _grant_id      TEXT,
    _user_id       TEXT,
    _client_id     TEXT,
    _redirect_uri  TEXT,
    _code_challenge TEXT,
    _resource      TEXT,
    _scopes        TEXT[],
    _expires_at    TIMESTAMPTZ
) RETURNS jsonb
LANGUAGE sql
AS $$
    WITH active_grant AS (
        INSERT INTO oauth_grants (id, user_id, client_id, resource, scopes)
        VALUES (_grant_id, _user_id, _client_id, _resource, _scopes)
        ON CONFLICT (user_id, client_id, resource) WHERE revoked_at IS NULL
        DO UPDATE SET scopes = EXCLUDED.scopes
        RETURNING id
    ),
    code AS (
        INSERT INTO oauth_authorization_codes (
            id,
            code_hash,
            grant_id,
            client_id,
            user_id,
            redirect_uri,
            code_challenge,
            resource,
            scopes,
            expires_at
        )
        SELECT _code_id,
               _code_hash,
               id,
               _client_id,
               _user_id,
               _redirect_uri,
               _code_challenge,
               _resource,
               _scopes,
               _expires_at
          FROM active_grant
        RETURNING id
    )
    SELECT jsonb_build_object(
        'grant_id', (SELECT id FROM active_grant),
        'code_id', (SELECT id FROM code)
    );
$$;

COMMENT ON FUNCTION create_oauth_authorization_code(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT[], TIMESTAMPTZ)
    IS 'Creates or updates one active OAuth grant and inserts one authorization code as one atomic statement. Returns {grant_id, code_id}.';

-- Serves the /mcp/connections render in one round-trip: the active grants of one
-- user, their client, scopes, dates and live token counts.
CREATE OR REPLACE FUNCTION get_oauth_connections_page_data(_user_id TEXT)
RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH grants AS (
        SELECT g.id,
               g.client_id,
               c.name AS client_name,
               g.resource,
               g.scopes,
               g.created_at,
               g.last_used_at,
               (
                   SELECT count(*)::int
                     FROM oauth_tokens t
                    WHERE t.grant_id = g.id
                      AND t.kind = 'access'
                      AND t.revoked_at IS NULL
                      AND t.expires_at > now()
               ) AS active_access_tokens,
               (
                   SELECT count(*)::int
                     FROM oauth_tokens t
                    WHERE t.grant_id = g.id
                      AND t.kind = 'refresh'
                      AND t.revoked_at IS NULL
                      AND t.rotated_at IS NULL
                      AND t.expires_at > now()
               ) AS active_refresh_tokens
          FROM oauth_grants g
          INNER JOIN oauth_clients c ON c.id = g.client_id
         WHERE g.user_id = _user_id
           AND g.revoked_at IS NULL
         ORDER BY g.created_at DESC, g.id DESC
    )
    SELECT jsonb_build_object(
        'grants', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', id,
                'client_id', client_id,
                'client_name', client_name,
                'resource', resource,
                'scopes', scopes,
                'created_at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'last_used_at', to_char(last_used_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'active_access_tokens', active_access_tokens,
                'active_refresh_tokens', active_refresh_tokens
            ) ORDER BY created_at DESC, id DESC)
            FROM grants
        ), '[]'::jsonb)
    );
$$;

COMMENT ON FUNCTION get_oauth_connections_page_data(TEXT)
    IS 'Returns the /mcp/connections page as one JSONB document: the active OAuth grants of one user with their client, scopes, dates and live token counts.';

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
               l.oauth_grant_id,
               l.oauth_client_id,
               l.oauth_client_name,
               l.client_name,
               l.client_version,
               l.client_session_id,
               l.ip,
               l.purpose,
               l.query,
               CASE WHEN jsonb_typeof(l.tool_arguments) = 'string'
                    THEN (l.tool_arguments #>> '{}')::jsonb ELSE l.tool_arguments END AS tool_arguments,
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
               CASE WHEN jsonb_typeof(l.result_meta) = 'string'
                    THEN (l.result_meta #>> '{}')::jsonb ELSE l.result_meta END AS result_meta,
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
                'oauth_grant_id', oauth_grant_id,
                'oauth_client_id', oauth_client_id,
                'oauth_client_name', oauth_client_name,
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

-- Shared by the documents page functions. Filters are built word by word so the
-- trigram indexes on immutable_unaccent(title) and
-- immutable_unaccent(immutable_authors_text(authors)) still serve each
-- condition; a bool_and over an array would force a sequential scan. Values are
-- quoted with %L: never pass SQL text into these functions.

-- Aggregates verification over a node and its descendants. A verified node
-- covers its whole subtree, so the node and its ancestors are checked first.
-- Otherwise verified means every node in the subtree is verified, partial when
-- some are, unverified otherwise.
CREATE OR REPLACE FUNCTION content_node_verification_state(_node_id INTEGER)
RETURNS TEXT
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH RECURSIVE ancestors AS (
        SELECT id, parent_id, verified_at
          FROM hierarchical_content_nodes
         WHERE id = _node_id
        UNION ALL
        SELECT parent.id, parent.parent_id, parent.verified_at
          FROM hierarchical_content_nodes parent
          JOIN ancestors ON ancestors.parent_id = parent.id
    ),
    subtree AS (
        SELECT id, verified_at
          FROM hierarchical_content_nodes
         WHERE id = _node_id
        UNION ALL
        SELECT child.id, child.verified_at
          FROM hierarchical_content_nodes child
          JOIN subtree ON child.parent_id = subtree.id
    )
    SELECT CASE
        WHEN EXISTS (
            SELECT 1
              FROM ancestors
             WHERE verified_at IS NOT NULL
        ) THEN 'verified'
        WHEN count(*) FILTER (WHERE verified_at IS NOT NULL) = 0 THEN 'unverified'
        WHEN count(*) FILTER (WHERE verified_at IS NOT NULL) = count(*) THEN 'verified'
        ELSE 'partial'
    END
    FROM subtree;
$$;

COMMENT ON FUNCTION content_node_verification_state(INTEGER)
    IS 'Returns verified when the node, an ancestor or every node in the subtree is verified, partial when some subtree nodes are and unverified otherwise.';

SET LOCAL client_min_messages = warning;
DROP FUNCTION IF EXISTS documents_filter_sql(TEXT[], TEXT[], TEXT[], TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS documents_filter_sql(TEXT[], TEXT[], TEXT[], TEXT, TEXT, TEXT, TEXT);
SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION documents_filter_sql(
    _author_words TEXT[],
    _author_names TEXT[],
    _title_words TEXT[],
    _kind TEXT,
    _content TEXT,
    _verification TEXT,
    _kind_expression TEXT
) RETURNS TEXT
LANGUAGE plpgsql
STABLE
PARALLEL SAFE
AS $$
DECLARE
    _filter TEXT := 'TRUE';
    _word   TEXT;
    _name   TEXT;
BEGIN
    FOREACH _word IN ARRAY COALESCE(_author_words, '{}'::text[]) LOOP
        _filter := _filter || format(
            ' AND immutable_unaccent(immutable_authors_text(n.authors)) ILIKE %L',
            '%' || immutable_unaccent(_word) || '%'
        );
    END LOOP;

    FOREACH _name IN ARRAY COALESCE(_author_names, '{}'::text[]) LOOP
        _filter := _filter || format(
            ' AND EXISTS (
                SELECT 1
                  FROM unnest(n.authors) AS author
                 WHERE lower(immutable_unaccent(author)) = lower(immutable_unaccent(%L))
            )',
            _name
        );
    END LOOP;

    FOREACH _word IN ARRAY COALESCE(_title_words, '{}'::text[]) LOOP
        _filter := _filter || format(
            ' AND immutable_unaccent(n.title) ILIKE %L',
            '%' || immutable_unaccent(_word) || '%'
        );
    END LOOP;

    IF COALESCE(_kind, '') <> '' THEN
        _filter := _filter || format(' AND (%s) = %L', _kind_expression, _kind);
    END IF;

    IF _content = 'sources' THEN
        _filter := _filter || ' AND n.derivative_kind IS NULL';
    ELSIF _content = 'derivatives' THEN
        _filter := _filter || ' AND n.derivative_kind IS NOT NULL';
    END IF;

    IF _verification IN ('verified', 'partial', 'unverified') THEN
        _filter := _filter || format(
            ' AND content_node_verification_state(n.id) = %L',
            _verification
        );
    END IF;

    RETURN _filter;
END;
$$;

COMMENT ON FUNCTION documents_filter_sql(TEXT[], TEXT[], TEXT[], TEXT, TEXT, TEXT, TEXT)
    IS 'Builds the WHERE fragment for the documents page filters, one condition per word, with %L-quoted values. Internal.';

-- Serves the list mode of /documents: the root page, the counts and the
-- pagination as one document. The filters are built inside so the per-word
-- trigram index plans survive; the whole page data is one client round-trip.
-- The author picker stays a separate query, run in parallel by the route: the
-- list scans the roots and serializing it here would add its duration to the
-- render.
--
-- The count runs first, then the page query receives literal LIMIT and OFFSET
-- values. A subquery in OFFSET makes the planner re-execute the chapter-stats
-- LATERAL; the literal keeps the plan on the primary-key order and the nested
-- loop.
--
-- The page roots are selected in page_nodes before the LATERAL, so the rows
-- skipped by OFFSET do not pay for their chapter stats. The stats count each
-- subtree node's chunks through content_chunks_node_chunk_unique
-- (content_node_id, chunk_index) instead of hashing the whole content_chunks
-- table. jit is off: the recursive LATERAL makes the planner estimate millions
-- of rows, and the JIT compilation costs more than the query.
SET LOCAL client_min_messages = warning;
DROP FUNCTION IF EXISTS get_documents_list_page_data(TEXT[], TEXT[], TEXT[], TEXT, TEXT, TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS get_documents_list_page_data(TEXT[], TEXT[], TEXT[], TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER);
SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION get_documents_list_page_data(
    _author_words TEXT[],
    _author_names TEXT[],
    _title_words TEXT[],
    _kind TEXT,
    _content TEXT,
    _verification TEXT,
    _embedding_model TEXT,
    _page INTEGER,
    _page_size INTEGER
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
PARALLEL SAFE
SET jit = off
AS $$
DECLARE
    _filters        TEXT;
    _total          INTEGER;
    _total_pages    INTEGER;
    _page_effective INTEGER;
    _offset         INTEGER;
    _result         JSONB;
BEGIN
    -- The list only shows roots, so the kind is the direct CASE; the recursive
    -- expression would walk every root for nothing.
    _filters := documents_filter_sql(
        _author_words,
        _author_names,
        _title_words,
        _kind,
        _content,
        _verification,
        $expr$CASE WHEN n.markdown_source_file IS NULL THEN 'book' ELSE 'document' END$expr$
    );

    EXECUTE format(
        'SELECT count(*)::int FROM hierarchical_content_nodes n WHERE n.parent_id IS NULL AND %s',
        _filters
    )
    INTO _total;

    _total_pages := CEIL(_total::numeric / _page_size)::int;
    _page_effective := CASE
        WHEN _total_pages > 0 THEN LEAST(GREATEST(_page, 1), _total_pages)
        ELSE 1
    END;
    _offset := (_page_effective - 1) * _page_size;

    EXECUTE format($query$
        WITH page_nodes AS (
            SELECT n.id,
                   n.nanoid,
                   n.title,
                   n.authors,
                   n.original_published_date,
                   n.source_url,
                   n.source_kind,
                   n.derivative_kind,
                   n.derivative_variant,
                   n.verified_at IS NOT NULL AS verified,
                   CASE WHEN n.markdown_source_file IS NULL THEN 'book' ELSE 'document' END AS kind
              FROM hierarchical_content_nodes n
             WHERE n.parent_id IS NULL AND %1$s
             ORDER BY n.original_published_date DESC NULLS LAST, n.id DESC
             LIMIT %2$s
             OFFSET %3$s
        ),
        page AS (
            SELECT pn.id,
                   pn.nanoid,
                   pn.title,
                   pn.authors,
                   pn.original_published_date,
                   pn.source_url,
                   pn.source_kind,
                   pn.derivative_kind,
                   pn.derivative_variant,
                   pn.verified,
                   content_node_verification_state(pn.id) AS verification_state,
                   pn.kind,
                   COALESCE(chunks.chapter_count, 0) AS chapter_count,
                   COALESCE(chunks.ready_chapter_count, 0) AS ready_chapter_count,
                   COALESCE(chunks.chunk_count, 0) AS chunk_count,
                   COALESCE(chunks.ready_chunk_count, 0) AS ready_chunk_count,
                   COALESCE(chunks.embedded_chunk_count, 0) AS embedded_chunk_count
              FROM page_nodes pn
              LEFT JOIN LATERAL (
                  WITH RECURSIVE subtree AS (
                      SELECT id, markdown_source_file
                        FROM hierarchical_content_nodes
                       WHERE id = pn.id
                      UNION ALL
                      SELECT child.id, child.markdown_source_file
                        FROM hierarchical_content_nodes child
                        JOIN subtree ON child.parent_id = subtree.id
                  ),
                  chapter_stats AS (
                      SELECT subtree.id,
                             (SELECT count(*)::int
                                FROM content_chunks c
                               WHERE c.content_node_id = subtree.id) AS chunk_count,
                             (SELECT count(*)::int
                                FROM content_chunks c
                               WHERE c.content_node_id = subtree.id
                                 AND c.embedding IS NOT NULL
                                 AND c.embedding_model = $1::text
                                 AND c.embedding_strategy = 'standard') AS ready_chunk_count,
                             (SELECT count(*)::int
                                FROM content_chunks c
                               WHERE c.content_node_id = subtree.id
                                 AND c.embedding IS NOT NULL) AS embedded_chunk_count
                        FROM subtree
                       WHERE subtree.markdown_source_file IS NOT NULL
                  )
                  SELECT count(*)::int AS chapter_count,
                         count(*) FILTER (
                             WHERE chunk_count > 0 AND ready_chunk_count = chunk_count
                         )::int AS ready_chapter_count,
                         COALESCE(sum(chunk_count), 0)::int AS chunk_count,
                         COALESCE(sum(ready_chunk_count), 0)::int AS ready_chunk_count,
                         COALESCE(sum(embedded_chunk_count), 0)::int AS embedded_chunk_count
                    FROM chapter_stats
              ) chunks ON true
        ),
        corpus AS (
            SELECT count(*)::int AS n
              FROM hierarchical_content_nodes
             WHERE parent_id IS NULL
        )
        SELECT jsonb_build_object(
            'mode', 'list',
            'documents', COALESCE((
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'nanoid', nanoid,
                        'title', title,
                        'authors', to_jsonb(authors),
                        'original_published_date', original_published_date,
                        'source_url', source_url,
                        'source_kind', source_kind,
                        'derivative_kind', derivative_kind,
                        'derivative_variant', derivative_variant,
                        'kind', kind,
                        'verified', verified,
                        'verification_state', verification_state,
                        'chapter_count', chapter_count,
                        'ready_chapter_count', ready_chapter_count,
                        'chunk_count', chunk_count,
                        'ready_chunk_count', ready_chunk_count,
                        'embedded_chunk_count', embedded_chunk_count
                    )
                    ORDER BY original_published_date DESC NULLS LAST, id DESC
                )
                FROM page
            ), '[]'::jsonb),
            'page', %4$s,
            'total', %5$s,
            'total_pages', %6$s,
            'corpus_total', (SELECT n FROM corpus),
            'selection_total', %5$s
        )
    $query$, _filters, _page_size, _offset, _page_effective, _total, _total_pages)
    INTO _result
    USING _embedding_model;

    RETURN _result;
END;
$$;

COMMENT ON FUNCTION get_documents_list_page_data(TEXT[], TEXT[], TEXT[], TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER)
    IS 'Returns the documents list page (root nodes), its pagination, the corpus and selection totals and the author options as one JSONB document.';

-- Serves one BM25 search render of /documents. pdb.snippets() runs in the page
-- CTE, so the snippets travel with the page in the same statement.
--
-- The count runs first, then the page query receives literal LIMIT and OFFSET
-- values, for the same plan reason as the list. jit is off for the same reason:
-- the planner's estimate for this shape is above the JIT threshold and the
-- compilation costs more than the query.
SET LOCAL client_min_messages = warning;
DROP FUNCTION IF EXISTS get_documents_search_page_data(TEXT, TEXT[], TEXT[], TEXT[], TEXT, TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS get_documents_search_page_data(TEXT, TEXT[], TEXT[], TEXT[], TEXT, TEXT, TEXT, INTEGER, INTEGER);
SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION get_documents_search_page_data(
    _q TEXT,
    _author_words TEXT[],
    _author_names TEXT[],
    _title_words TEXT[],
    _kind TEXT,
    _content TEXT,
    _verification TEXT,
    _page INTEGER,
    _page_size INTEGER
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
PARALLEL SAFE
SET jit = off
AS $$
DECLARE
    _filters         TEXT;
    _match           TEXT;
    _kind_expression TEXT;
    _total           INTEGER;
    _total_pages     INTEGER;
    _page_effective  INTEGER;
    _offset          INTEGER;
    _result          JSONB;
BEGIN
    _kind_expression := $expr$(
        WITH RECURSIVE ancestors AS (
            SELECT id, parent_id, markdown_source_file
              FROM hierarchical_content_nodes
             WHERE id = n.id
            UNION ALL
            SELECT parent.id, parent.parent_id, parent.markdown_source_file
              FROM hierarchical_content_nodes parent
              JOIN ancestors ON ancestors.parent_id = parent.id
        )
        SELECT CASE WHEN markdown_source_file IS NULL THEN 'book' ELSE 'document' END
          FROM ancestors
         WHERE parent_id IS NULL
    )$expr$;

    _filters := documents_filter_sql(
        _author_words,
        _author_names,
        _title_words,
        _kind,
        _content,
        _verification,
        _kind_expression
    );
    _match := '(n.content_fr @@@ pdb.parse($1, lenient => true) OR n.content_en @@@ pdb.parse($1, lenient => true))';

    EXECUTE format(
        'SELECT count(*)::int FROM hierarchical_content_nodes n WHERE %s AND %s',
        _filters,
        _match
    )
    INTO _total
    USING _q;

    _total_pages := CEIL(_total::numeric / _page_size)::int;
    _page_effective := CASE
        WHEN _total_pages > 0 THEN LEAST(GREATEST(_page, 1), _total_pages)
        ELSE 1
    END;
    _offset := (_page_effective - 1) * _page_size;

    EXECUTE format($query$
        WITH page AS (
            SELECT n.id,
                   n.nanoid,
                   n.title,
                   n.authors,
                   n.original_published_date,
                   n.source_url,
                   n.source_kind,
                   n.derivative_kind,
                   n.derivative_variant,
                   n.verified_at IS NOT NULL AS verified,
                   content_node_verification_state(n.id) AS verification_state,
                   %3$s AS kind,
                   pdb.snippets(
                       n.content_fr,
                       max_num_chars => 200,
                       start_tag => '<mark>',
                       end_tag => '</mark>',
                       "limit" => 3
                   ) AS snippets_fr,
                   pdb.snippets(
                       n.content_en,
                       max_num_chars => 200,
                       start_tag => '<mark>',
                       end_tag => '</mark>',
                       "limit" => 3
                   ) AS snippets_en,
                   pdb.score(n.id) AS bm25_score
              FROM hierarchical_content_nodes n
             WHERE %1$s AND %2$s
             ORDER BY bm25_score DESC, n.id ASC
             LIMIT %4$s
             OFFSET %5$s
        ),
        corpus AS (
            SELECT count(*)::int AS n
              FROM hierarchical_content_nodes
        ),
        selection AS (
            SELECT count(*)::int AS n
              FROM hierarchical_content_nodes n
             WHERE %1$s
        )
        SELECT jsonb_build_object(
            'mode', 'bm25',
            'documents', COALESCE((
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', id,
                        'nanoid', nanoid,
                        'title', title,
                        'authors', to_jsonb(authors),
                        'original_published_date', original_published_date,
                        'source_url', source_url,
                        'source_kind', source_kind,
                        'derivative_kind', derivative_kind,
                        'derivative_variant', derivative_variant,
                        'kind', kind,
                        'verified', verified,
                        'verification_state', verification_state,
                        'snippets', to_jsonb(COALESCE(snippets_fr, '{}'::text[]) || COALESCE(snippets_en, '{}'::text[]))
                    )
                    ORDER BY bm25_score DESC, id ASC
                )
                FROM page
            ), '[]'::jsonb),
            'page', %6$s,
            'total', %7$s,
            'total_pages', %8$s,
            'corpus_total', (SELECT n FROM corpus),
            'selection_total', (SELECT n FROM selection)
        )
    $query$, _filters, _match, _kind_expression, _page_size, _offset, _page_effective, _total, _total_pages)
    INTO _result
    USING _q;

    RETURN _result;
END;
$$;

COMMENT ON FUNCTION get_documents_search_page_data(TEXT, TEXT[], TEXT[], TEXT[], TEXT, TEXT, TEXT, INTEGER, INTEGER)
    IS 'Returns one BM25 search page, its pagination, the corpus and selection totals and the author options as one JSONB document.';

SET LOCAL client_min_messages = warning;
DROP FUNCTION IF EXISTS get_documents_page_data(TEXT, TEXT[], TEXT[], TEXT[], TEXT, TEXT, TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS get_documents_page_data(TEXT, TEXT[], TEXT[], TEXT[], TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER);
SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION get_documents_page_data(
    _q TEXT,
    _author_words TEXT[],
    _author_names TEXT[],
    _title_words TEXT[],
    _kind TEXT,
    _content TEXT,
    _verification TEXT,
    _embedding_model TEXT,
    _page INTEGER,
    _page_size INTEGER
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
PARALLEL SAFE
AS $$
BEGIN
    IF NULLIF(_q, '') IS NULL THEN
        RETURN get_documents_list_page_data(
            _author_words,
            _author_names,
            _title_words,
            _kind,
            _content,
            _verification,
            _embedding_model,
            _page,
            _page_size
        );
    END IF;

    RETURN get_documents_search_page_data(
        _q,
        _author_words,
        _author_names,
        _title_words,
        _kind,
        _content,
        _verification,
        _page,
        _page_size
    );
END;
$$;

COMMENT ON FUNCTION get_documents_page_data(TEXT, TEXT[], TEXT[], TEXT[], TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER)
    IS 'Serves one /documents render: list mode when _q is empty, BM25 search mode otherwise. Author options are included.';

-- Serves the MCP vectorize() tool: one call resolves every query embedding cache
-- lookup and bumps the hit counters, instead of one UPDATE per text.
CREATE OR REPLACE FUNCTION get_query_embeddings(_keys jsonb)
RETURNS jsonb
LANGUAGE sql
VOLATILE
AS $$
    WITH keys AS (
        SELECT query_hash, embedding_provider, embedding_model, embedding_dimension
          FROM jsonb_to_recordset(_keys) AS k(
              query_hash TEXT,
              embedding_provider TEXT,
              embedding_model TEXT,
              embedding_dimension INTEGER
          )
    ),
    updated AS (
        UPDATE query_embedding_cache c
           SET last_used_at = now(),
               hit_count = c.hit_count + 1
          FROM keys k
         WHERE c.query_hash = k.query_hash
           AND c.embedding_provider = k.embedding_provider
           AND c.embedding_model = k.embedding_model
           AND c.embedding_dimension = k.embedding_dimension
        RETURNING c.query_hash, c.embedding_provider, c.embedding_model,
                  c.embedding_dimension, c.embedding::text AS embedding
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'query_hash', query_hash,
        'embedding_provider', embedding_provider,
        'embedding_model', embedding_model,
        'embedding_dimension', embedding_dimension,
        'embedding', embedding
    )), '[]'::jsonb)
      FROM updated;
$$;

COMMENT ON FUNCTION get_query_embeddings(JSONB)
    IS 'Returns the cached query embeddings for the given keys as one JSONB array and bumps their hit counters.';

-- Stores the vectors produced for the cache misses in one statement.
CREATE OR REPLACE FUNCTION put_query_embeddings(_rows jsonb)
RETURNS void
LANGUAGE sql
VOLATILE
AS $$
    INSERT INTO query_embedding_cache (
        query_hash,
        embedding_provider,
        embedding_model,
        embedding_dimension,
        embedding
    )
    SELECT query_hash, embedding_provider, embedding_model, embedding_dimension,
           embedding::vector
      FROM jsonb_to_recordset(_rows) AS r(
          query_hash TEXT,
          embedding_provider TEXT,
          embedding_model TEXT,
          embedding_dimension INTEGER,
          embedding TEXT
      )
    ON CONFLICT ON CONSTRAINT query_embedding_cache_key_unique DO NOTHING;
$$;

COMMENT ON FUNCTION put_query_embeddings(JSONB)
    IS 'Inserts the given query embedding cache rows in one statement; existing keys are kept.';

-- Tells whether a viewer may see a collection. The owner always sees it; other
-- users see a published public collection, or a published shared collection
-- when they appear in collection_shares. Every list, page and MCP query uses
-- this single rule.
CREATE OR REPLACE FUNCTION can_view_collection(
    _collection_id BIGINT,
    _viewer_user_id TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM collections c
         WHERE c.id = _collection_id
           AND (
               c.owner_user_id = _viewer_user_id
               OR (
                   NOT c.draft
                   AND (
                       c.visibility = 'public'
                       OR (
                           c.visibility = 'shared'
                           AND EXISTS (
                               SELECT 1
                                 FROM collection_shares s
                                WHERE s.collection_id = c.id
                                  AND s.user_id = _viewer_user_id
                           )
                       )
                   )
               )
           )
    );
$$;

COMMENT ON FUNCTION can_view_collection(BIGINT, TEXT)
    IS 'Tells whether a viewer may see a collection: its owner, any user when it is published and public, or a user listed in collection_shares when it is published and shared.';

-- Returns one collection page as a single JSONB document: the collection, its
-- owner display name, and its items ordered by title. A collection the viewer
-- cannot see is absent. A node that disappeared from the corpus keeps its slug
-- and has available=false. The kind follows the root of the node, as in
-- document-search.js: a chapter takes the kind of its book.
SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS get_collection_page_data(TEXT);

SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION get_collection_page_data(
    _nanoid TEXT,
    _viewer_user_id TEXT
)
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
    WITH collection AS (
        SELECT
            c.id,
            c.nanoid,
            c.slug,
            c.title,
            c.draft,
            c.visibility,
            c.owner_user_id,
            c.body_html,
            (c.body_js <> '') AS has_script,
            to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
            to_char(c.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at,
            u.display_name AS owner_display_name
          FROM collections c
          JOIN users u ON u.id = c.owner_user_id
         WHERE c.nanoid = _nanoid
           AND can_view_collection(c.id, _viewer_user_id)
    ),
    items AS (
        SELECT
            ci.node_nanoid,
            n.id AS node_id,
            n.slug AS node_slug,
            n.title,
            n.authors,
            n.original_published_date,
            n.source_kind,
            root.kind
          FROM collection c
          JOIN collection_items ci ON ci.collection_id = c.id
          LEFT JOIN hierarchical_content_nodes n ON n.nanoid = ci.node_nanoid
          LEFT JOIN LATERAL (
              WITH RECURSIVE ancestors AS (
                  SELECT id, parent_id, markdown_source_file
                    FROM hierarchical_content_nodes
                   WHERE id = n.id
                  UNION ALL
                  SELECT parent.id, parent.parent_id, parent.markdown_source_file
                    FROM hierarchical_content_nodes parent
                    JOIN ancestors ON ancestors.parent_id = parent.id
              )
              SELECT CASE WHEN markdown_source_file IS NULL THEN 'book' ELSE 'document' END AS kind
                FROM ancestors
               WHERE parent_id IS NULL
          ) root ON true
    )
    SELECT jsonb_build_object(
        'collection', (
            SELECT jsonb_build_object(
                'nanoid', c.nanoid,
                'slug', c.slug,
                'title', c.title,
                'draft', c.draft,
                'visibility', c.visibility,
                'is_owner', c.owner_user_id = _viewer_user_id,
                'shared_with', CASE
                    WHEN c.owner_user_id = _viewer_user_id THEN COALESCE((
                        SELECT jsonb_agg(
                            jsonb_build_object(
                                'email', shared_user.email,
                                'display_name', shared_user.display_name
                            )
                            ORDER BY shared_user.display_name, shared_user.email
                        )
                          FROM collection_shares s
                          JOIN users shared_user ON shared_user.id = s.user_id
                         WHERE s.collection_id = c.id
                    ), '[]'::jsonb)
                    ELSE '[]'::jsonb
                END,
                'body_html', c.body_html,
                'has_script', c.has_script,
                'created_at', c.created_at,
                'updated_at', c.updated_at,
                'owner_display_name', c.owner_display_name
            )
              FROM collection c
        ),
        'items', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'node_slug', i.node_slug,
                    'node_nanoid', i.node_nanoid,
                    'title', i.title,
                    'authors', i.authors,
                    'original_published_date', i.original_published_date,
                    'source_kind', i.source_kind,
                    'kind', i.kind,
                    'available', i.node_id IS NOT NULL
                )
                ORDER BY i.title NULLS LAST, i.node_nanoid
            )
              FROM items i
        ), '[]'::jsonb)
    );
$$;

COMMENT ON FUNCTION get_collection_page_data(TEXT, TEXT)
    IS 'Returns one collection page as a JSONB document: the collection, its owner display name, and its items ordered by title. The collection is present only when can_view_collection allows the viewer. shared_with lists the shared users only for the owner. Items are stored by node nanoid; a missing node keeps its nanoid and has available=false.';

-- Returns the /collections/ index page as one JSONB document: a page of
-- collections with their owner and item count, plus the pagination bounds.
-- Only the collections can_view_collection allows for the viewer are listed.
-- The requested page is clamped to the last page, so an out-of-range URL still
-- shows the last page instead of an empty list.
SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS get_collections_page_data(INT, INT);

SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION get_collections_page_data(
    _viewer_user_id TEXT,
    _page INT DEFAULT 1,
    _page_size INT DEFAULT 20
)
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
    WITH filtered AS (
        SELECT
            c.id,
            c.nanoid,
            c.slug,
            c.title,
            c.draft,
            c.visibility,
            u.display_name AS owner_display_name,
            count(ci.node_nanoid)::int AS item_count,
            c.created_at,
            c.updated_at
          FROM collections c
          JOIN users u ON u.id = c.owner_user_id
          LEFT JOIN collection_items ci ON ci.collection_id = c.id
         WHERE can_view_collection(c.id, _viewer_user_id)
         GROUP BY c.id, u.display_name
    ),
    meta AS (
        SELECT count(*)::int AS total FROM filtered
    ),
    bounds AS (
        SELECT
            GREATEST(1, _page) AS page,
            GREATEST(1, _page_size) AS page_size,
            GREATEST(1, CEIL(meta.total::numeric / GREATEST(1, _page_size)))::int AS total_pages
          FROM meta
    ),
    page AS (
        SELECT
            f.nanoid,
            f.slug,
            f.title,
            f.draft,
            f.visibility,
            f.owner_display_name,
            f.item_count,
            to_char(f.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
            to_char(f.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
          FROM filtered f, bounds b
         ORDER BY f.updated_at DESC, f.title, f.nanoid
         LIMIT (SELECT page_size FROM bounds)
        OFFSET (SELECT (LEAST(page, total_pages) - 1) * page_size FROM bounds)
    )
    SELECT jsonb_build_object(
        'collections', COALESCE((
            SELECT jsonb_agg(to_jsonb(p) ORDER BY p.updated_at DESC, p.title, p.nanoid)
              FROM page p
        ), '[]'::jsonb),
        'total', (SELECT total FROM meta),
        'page', (SELECT LEAST(page, total_pages) FROM bounds),
        'page_size', (SELECT page_size FROM bounds),
        'total_pages', (SELECT total_pages FROM bounds)
    );
$$;

COMMENT ON FUNCTION get_collections_page_data(TEXT, INT, INT)
    IS 'Returns the /collections/ index page as one JSONB document: a page of collections with their owner and item count, plus the pagination bounds. Only the collections can_view_collection allows for the viewer are listed.';

-- Returns the /welcome/ page as one JSONB document: the four latest collections
-- and the user's MCP onboarding state. The collections part reuses
-- get_collections_page_data so the welcome page and /collections/ share one
-- order. A call counts as a confirmation only when the tool succeeded; failed
-- attempts and a token that opened a session stay visible for the page to
-- explain.
CREATE OR REPLACE FUNCTION get_welcome_page_data(_user_id TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
    WITH tokens AS (
        SELECT count(*)::int AS active_token_count,
               max(t.last_used) AS last_used
          FROM api_tokens t
         WHERE t.user_id = _user_id
           AND (t.expires_at IS NULL OR t.expires_at > now())
    ),
    latest_token AS (
        SELECT t.name, t.created_at
          FROM api_tokens t
         WHERE t.user_id = _user_id
           AND (t.expires_at IS NULL OR t.expires_at > now())
         ORDER BY t.created_at DESC, t.id DESC
         LIMIT 1
    ),
    oauth_grant_state AS (
        SELECT count(*)::int AS active_grant_count,
               max(g.last_used_at) AS last_used
          FROM oauth_grants g
         WHERE g.user_id = _user_id
           AND g.revoked_at IS NULL
    ),
    latest_oauth_grant AS (
        SELECT c.name, g.created_at
          FROM oauth_grants g
          INNER JOIN oauth_clients c ON c.id = g.client_id
         WHERE g.user_id = _user_id
           AND g.revoked_at IS NULL
         ORDER BY g.created_at DESC, g.id DESC
         LIMIT 1
    ),
    calls AS (
        SELECT count(*)::int AS call_count,
               count(*) FILTER (WHERE l.success)::int AS success_count
          FROM mcp_access_log l
         WHERE l.user_id = _user_id
    )
    SELECT jsonb_build_object(
        'collections', get_collections_page_data(_viewer_user_id => _user_id, _page => 1, _page_size => 4)->'collections',
        'mcp', jsonb_build_object(
            'active_token_count', (SELECT active_token_count FROM tokens),
            'latest_token_name', (SELECT name FROM latest_token),
            'latest_token_created_at', (SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM latest_token),
            'token_last_used', (SELECT to_char(last_used AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM tokens),
            'active_oauth_grant_count', (SELECT active_grant_count FROM oauth_grant_state),
            'latest_oauth_client_name', (SELECT name FROM latest_oauth_grant),
            'latest_oauth_created_at', (SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM latest_oauth_grant),
            'oauth_last_used', (SELECT to_char(last_used AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM oauth_grant_state),
            'call_count', (SELECT call_count FROM calls),
            'success_count', (SELECT success_count FROM calls)
        )
    );
$$;

COMMENT ON FUNCTION get_welcome_page_data(TEXT)
    IS 'Returns the /welcome/ page as one JSONB document: the four latest collections and the MCP onboarding state (API tokens, OAuth grants, attempts and successful calls).';

-- ─────────────────────────────────────────────────────────────────────────────
-- User invitations
-- ─────────────────────────────────────────────────────────────────────────────

-- The status order is the contract: revoked and rejected win, then accepted,
-- then expiry, then moderation, then pending. The page, the quota count and
-- the acceptance all read this function. The three-argument version is dropped
-- with CASCADE because the functions below depend on it; they are recreated in
-- the same transaction.
SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS invitation_status(timestamp with time zone, timestamp with time zone, timestamp with time zone) CASCADE;

SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION invitation_status(
    _accepted_at timestamp with time zone,
    _revoked_at timestamp with time zone,
    _rejected_at timestamp with time zone,
    _approved_at timestamp with time zone,
    _expires_at timestamp with time zone,
    _moderation_expires_at timestamp with time zone
) RETURNS text
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    SELECT CASE
        WHEN _revoked_at IS NOT NULL THEN 'revoked'
        WHEN _rejected_at IS NOT NULL THEN 'rejected'
        WHEN _accepted_at IS NOT NULL THEN 'accepted'
        WHEN _approved_at IS NULL THEN
            CASE
                WHEN _moderation_expires_at IS NULL OR _moderation_expires_at <= now() THEN 'expired'
                ELSE 'awaiting_moderation'
            END
        WHEN _expires_at <= now() THEN 'expired'
        ELSE 'pending'
    END;
$$;

COMMENT ON FUNCTION invitation_status(timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone)
    IS 'Returns revoked, rejected, accepted, expired, awaiting_moderation or pending for one invitation; the order is the contract used by the quota count.';

-- Returns the private invitations page: the inviter quota, the invitations
-- created by the user, and the flat nodes of the user's private branch. The
-- branch starts at the parent (displayed only as a label) and recurses from
-- the current user. A sibling of the current user is never returned.
-- Used by route: src/routes/(private)/invitations/+page.server.js
CREATE OR REPLACE FUNCTION get_invitations_page_data(_user_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH RECURSIVE
    me AS (
        SELECT id, display_name, invitation_quota
        FROM users
        WHERE id = _user_id
    ),
    active_counts AS (
        SELECT inviter_user_id, count(*)::int AS used
        FROM invitations
        WHERE invitation_status(
            accepted_at,
            revoked_at,
            rejected_at,
            approved_at,
            expires_at,
            moderation_expires_at
        ) IN ('awaiting_moderation', 'pending', 'accepted')
        GROUP BY inviter_user_id
    ),
    email_send_history AS (
        SELECT invitation_id,
               jsonb_agg(
                   to_char(sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                   ORDER BY sent_at DESC
               ) AS sent_at_list
        FROM invitation_email_sends
        GROUP BY invitation_id
    ),
    parent AS (
        SELECT i.inviter_user_id AS id, u.display_name, u.invitation_quota
        FROM invitations i
        JOIN users u ON u.id = i.inviter_user_id
        WHERE i.accepted_user_id = _user_id
        LIMIT 1
    ),
    invitations_list AS (
        SELECT
            i.id,
            i.firstname,
            i.lastname,
            i.email,
            i.phone,
            i.locale,
            i.token,
            i.granted_invitation_quota,
            i.email_requested,
            i.created_at,
            i.expires_at,
            i.approved_at,
            i.rejected_at,
            i.moderation_expires_at,
            i.moderation_note,
            i.inviter_notified_at,
            i.accepted_at,
            i.accepted_user_id,
            i.revoked_at,
            invitation_status(
                i.accepted_at,
                i.revoked_at,
                i.rejected_at,
                i.approved_at,
                i.expires_at,
                i.moderation_expires_at
            ) AS status,
            accepted_user.display_name AS accepted_display_name,
            accepted_user.locale AS accepted_user_locale,
            accepted_user.invitation_quota AS accepted_user_quota,
            moderator.display_name AS moderator_display_name,
            COALESCE(ac.used, 0) AS accepted_user_used,
            es.sent_at_list AS email_sends
        FROM invitations i
        LEFT JOIN users accepted_user ON accepted_user.id = i.accepted_user_id
        LEFT JOIN users moderator ON moderator.id = i.moderated_by_user_id
        LEFT JOIN active_counts ac ON ac.inviter_user_id = i.accepted_user_id
        LEFT JOIN email_send_history es ON es.invitation_id = i.id
        WHERE i.inviter_user_id = _user_id
    ),
    seeds AS (
        SELECT
            'user:' || parent.id AS node_key,
            NULL::text AS parent_key,
            'parent'::text AS kind,
            parent.display_name AS label,
            NULL::text AS status,
            NULL::text AS user_id,
            NULL::timestamptz AS invited_at,
            parent.invitation_quota AS quota,
            COALESCE(ac.used, 0) AS used,
            CASE
                WHEN parent.invitation_quota = -1 THEN NULL
                ELSE GREATEST(parent.invitation_quota - COALESCE(ac.used, 0), 0)
            END AS remaining,
            parent.invitation_quota = -1 AS unlimited,
            ARRAY['0']::text[] AS path
        FROM parent
        LEFT JOIN active_counts ac ON ac.inviter_user_id = parent.id
        UNION ALL
        SELECT
            'user:' || me.id,
            CASE WHEN parent.id IS NULL THEN NULL ELSE 'user:' || parent.id END,
            'me',
            me.display_name,
            NULL::text,
            me.id,
            NULL::timestamptz,
            me.invitation_quota,
            COALESCE(ac.used, 0),
            CASE
                WHEN me.invitation_quota = -1 THEN NULL
                ELSE GREATEST(me.invitation_quota - COALESCE(ac.used, 0), 0)
            END,
            me.invitation_quota = -1,
            CASE WHEN parent.id IS NULL THEN ARRAY['1']::text[] ELSE ARRAY['0', '1']::text[] END
        FROM me
        LEFT JOIN parent ON TRUE
        LEFT JOIN active_counts ac ON ac.inviter_user_id = me.id
    ),
    tree AS (
        SELECT * FROM seeds
        UNION ALL
        SELECT
            child.node_key,
            child.parent_key,
            child.kind,
            child.label,
            child.status,
            child.user_id,
            child.invited_at,
            child.quota,
            child.used,
            child.remaining,
            child.unlimited,
            t.path || child.sort_key
        FROM tree t
        CROSS JOIN LATERAL (
            SELECT
                CASE
                    WHEN i.accepted_user_id IS NOT NULL THEN 'user:' || i.accepted_user_id
                    ELSE 'invitation:' || i.id
                END AS node_key,
                t.node_key AS parent_key,
                CASE
                    WHEN i.accepted_user_id IS NOT NULL THEN 'user'
                    ELSE 'invitation'
                END AS kind,
                CASE
                    WHEN i.accepted_user_id IS NOT NULL THEN accepted_user.display_name
                    ELSE COALESCE(NULLIF(concat_ws(' ', i.firstname, i.lastname), ''), i.email)
                END AS label,
                CASE
                    WHEN i.accepted_user_id IS NOT NULL THEN NULL
                    ELSE invitation_status(
                        i.accepted_at,
                        i.revoked_at,
                        i.rejected_at,
                        i.approved_at,
                        i.expires_at,
                        i.moderation_expires_at
                    )
                END AS status,
                i.accepted_user_id AS user_id,
                i.created_at AS invited_at,
                CASE
                    WHEN i.accepted_user_id IS NOT NULL THEN accepted_user.invitation_quota
                    ELSE i.granted_invitation_quota
                END AS quota,
                CASE
                    WHEN i.accepted_user_id IS NOT NULL THEN COALESCE(ac.used, 0)
                    ELSE NULL
                END AS used,
                CASE
                    WHEN i.accepted_user_id IS NULL THEN NULL
                    WHEN accepted_user.invitation_quota = -1 THEN NULL
                    ELSE GREATEST(accepted_user.invitation_quota - COALESCE(ac.used, 0), 0)
                END AS remaining,
                CASE
                    WHEN i.accepted_user_id IS NOT NULL THEN accepted_user.invitation_quota = -1
                    ELSE i.granted_invitation_quota = -1
                END AS unlimited,
                ARRAY[
                    to_char(i.created_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS'),
                    lpad(i.id::text, 20, '0')
                ]::text[] AS sort_key
            FROM invitations i
            LEFT JOIN users accepted_user ON accepted_user.id = i.accepted_user_id
            LEFT JOIN active_counts ac ON ac.inviter_user_id = i.accepted_user_id
            WHERE i.inviter_user_id = t.user_id
        ) child
    )
    CYCLE node_key SET is_cycle USING cycle_path
    SELECT jsonb_build_object(
        'me', (
            SELECT jsonb_build_object(
                'id', me.id,
                'display_name', me.display_name,
                'quota', me.invitation_quota,
                'used', COALESCE(ac.used, 0),
                'remaining', CASE
                    WHEN me.invitation_quota = -1 THEN NULL
                    ELSE GREATEST(me.invitation_quota - COALESCE(ac.used, 0), 0)
                END,
                'unlimited', me.invitation_quota = -1
            )
            FROM me
            LEFT JOIN active_counts ac ON ac.inviter_user_id = me.id
        ),
        'parent', (
            SELECT jsonb_build_object('id', parent.id, 'display_name', parent.display_name)
            FROM parent
        ),
        'invitations', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', i.id,
                'firstname', i.firstname,
                'lastname', i.lastname,
                'email', i.email,
                'phone', i.phone,
                'locale', i.locale,
                'token', i.token,
                'granted_invitation_quota', i.granted_invitation_quota,
                'email_requested', i.email_requested,
                'status', i.status,
                'created_at', to_char(i.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'expires_at', to_char(i.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'approved_at', to_char(i.approved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'rejected_at', to_char(i.rejected_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'moderation_expires_at', to_char(i.moderation_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'moderation_note', i.moderation_note,
                'inviter_notified_at', to_char(i.inviter_notified_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'accepted_at', to_char(i.accepted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'revoked_at', to_char(i.revoked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'accepted_display_name', i.accepted_display_name,
                'moderator_display_name', i.moderator_display_name,
                'email_sends', COALESCE(i.email_sends, '[]'::jsonb),
                'accepted_user', CASE
                    WHEN i.accepted_user_id IS NULL THEN NULL
                    ELSE jsonb_build_object(
                        'locale', i.accepted_user_locale,
                        'quota', i.accepted_user_quota,
                        'used', i.accepted_user_used,
                        'remaining', CASE
                            WHEN i.accepted_user_quota = -1 THEN NULL
                            ELSE GREATEST(i.accepted_user_quota - i.accepted_user_used, 0)
                        END,
                        'unlimited', i.accepted_user_quota = -1
                    )
                END
            ) ORDER BY i.created_at DESC, i.id DESC)
            FROM invitations_list i
        ), '[]'::jsonb),
        'tree_nodes', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'node_key', t.node_key,
                'parent_key', t.parent_key,
                'kind', t.kind,
                'label', t.label,
                'status', t.status,
                'invited_at', to_char(t.invited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'quota', t.quota,
                'used', t.used,
                'remaining', t.remaining,
                'unlimited', t.unlimited
            ) ORDER BY t.path)
            FROM tree t
            WHERE NOT t.is_cycle
        ), '[]'::jsonb)
    );
$$;

COMMENT ON FUNCTION get_invitations_page_data(text)
    IS 'Returns the quota, the invitations created by one user and the flat nodes of that user private branch as one JSONB document.';

-- Returns the admin users page: the users matching the search, their current
-- quota and their active invitation count. The count uses the same status list
-- as create_invitation, so the moderator sees why a user cannot invite more.
-- Used by route: src/routes/(private)/admin/users/+page.server.js
CREATE OR REPLACE FUNCTION get_admin_users_page_data(
    _search text,
    _limit integer,
    _offset integer
) RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH active_counts AS (
        SELECT inviter_user_id, count(*)::int AS used
        FROM invitations
        WHERE invitation_status(
            accepted_at,
            revoked_at,
            rejected_at,
            approved_at,
            expires_at,
            moderation_expires_at
        ) IN ('awaiting_moderation', 'pending', 'accepted')
        GROUP BY inviter_user_id
    ),
    filtered AS (
        SELECT
            u.id,
            u.email,
            u.display_name,
            u.is_active,
            u.is_admin,
            u.invitation_quota,
            COALESCE(ac.used, 0) AS active_invitation_count
        FROM users u
        LEFT JOIN active_counts ac ON ac.inviter_user_id = u.id
        WHERE _search IS NULL
           OR _search = ''
           OR u.email ILIKE '%' || _search || '%'
           OR u.display_name ILIKE '%' || _search || '%'
    ),
    page AS (
        SELECT *
        FROM filtered
        ORDER BY email
        LIMIT _limit
        OFFSET _offset
    ),
    total AS (
        SELECT count(*)::int AS n FROM filtered
    )
    SELECT jsonb_build_object(
        'users', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', id,
                'email', email,
                'display_name', display_name,
                'is_active', is_active,
                'is_admin', is_admin,
                'invitation_quota', invitation_quota,
                'active_invitation_count', active_invitation_count
            ) ORDER BY email)
            FROM page
        ), '[]'::jsonb),
        'total', (SELECT n FROM total)
    );
$$;

COMMENT ON FUNCTION get_admin_users_page_data(text, integer, integer)
    IS 'Returns the users matching _search (up to _limit rows from _offset) with their current quota and active invitation count, plus the total row count, as one JSONB document.';

-- Creates one invitation for a user. The row lock on users serializes two
-- creations by the same user, so the quota cannot be exceeded by a race.
-- The granted quota is capped by the inviter quota. With moderation enabled,
-- the invitation waits for the admin and its link validity starts at approval.
-- An administrator's invitation is approved at creation and never enters the
-- moderation queue: the admin does not moderate their own invitations.
-- Used by route: src/routes/(private)/invitations/+page.server.js
SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS create_invitation(text, text, text, text, text, text, integer);

SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION create_invitation(
    _inviter_user_id text,
    _firstname text,
    _lastname text,
    _email text,
    _phone text,
    _locale text,
    _granted_invitation_quota integer,
    _email_requested boolean,
    _moderation_enabled boolean,
    _moderator_message text
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    _quota integer;
    _is_admin boolean;
    _needs_moderation boolean;
    _used integer;
    _invitation invitations%ROWTYPE;
BEGIN
    SELECT invitation_quota, is_admin
    INTO _quota, _is_admin
    FROM users
    WHERE id = _inviter_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'inviter_not_found');
    END IF;

    _needs_moderation := COALESCE(_moderation_enabled, false) AND NOT _is_admin;

    IF _firstname IS NULL
       OR _lastname IS NULL
       OR BTRIM(_firstname) = ''
       OR BTRIM(_lastname) = '' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'name_required');
    END IF;

    IF _granted_invitation_quota IS NULL OR _granted_invitation_quota < -1 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_quota');
    END IF;

    IF _quota <> -1
       AND (_granted_invitation_quota = -1 OR _granted_invitation_quota > _quota) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'grant_exceeds_quota');
    END IF;

    IF _quota <> -1 THEN
        SELECT count(*)::int
        INTO _used
        FROM invitations
        WHERE inviter_user_id = _inviter_user_id
          AND invitation_status(
              accepted_at,
              revoked_at,
              rejected_at,
              approved_at,
              expires_at,
              moderation_expires_at
          ) IN ('awaiting_moderation', 'pending', 'accepted');

        IF _used >= _quota THEN
            RETURN jsonb_build_object('ok', false, 'reason', 'quota_exhausted');
        END IF;
    END IF;

    INSERT INTO invitations (
        inviter_user_id,
        firstname,
        lastname,
        email,
        phone,
        locale,
        granted_invitation_quota,
        email_requested,
        approved_at,
        moderation_expires_at,
        moderator_message
    )
    VALUES (
        _inviter_user_id,
        BTRIM(_firstname),
        BTRIM(_lastname),
        NULLIF(BTRIM(_email), ''),
        NULLIF(BTRIM(_phone), ''),
        _locale,
        _granted_invitation_quota,
        COALESCE(_email_requested, false),
        CASE WHEN _needs_moderation THEN NULL ELSE now() END,
        CASE WHEN _needs_moderation THEN now() + interval '15 days' ELSE NULL END,
        CASE WHEN _needs_moderation THEN NULLIF(BTRIM(_moderator_message), '') ELSE NULL END
    )
    RETURNING * INTO _invitation;

    RETURN jsonb_build_object(
        'ok', true,
        'invitation', jsonb_build_object(
            'id', _invitation.id,
            'token', _invitation.token,
            'expires_at', to_char(_invitation.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'moderation_expires_at', to_char(_invitation.moderation_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'approved', _invitation.approved_at IS NOT NULL
        )
    );
END;
$$;

COMMENT ON FUNCTION create_invitation(text, text, text, text, text, text, integer, boolean, boolean, text)
    IS 'Creates one invitation after checking the inviter quota and the granted quota cap; with moderation a non-admin invitation waits for approval, while an administrator invitation is approved at creation. Returns ok=false with a stable reason when refused.';

-- Used by route: src/routes/(public)/invitations/accept/[token]/+page.server.js
CREATE OR REPLACE FUNCTION get_invitation_accept_page_data(_token text)
RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    SELECT COALESCE((
        SELECT jsonb_build_object(
            'found', true,
            'status', invitation_status(
                i.accepted_at,
                i.revoked_at,
                i.rejected_at,
                i.approved_at,
                i.expires_at,
                i.moderation_expires_at
            ),
            'firstname', i.firstname,
            'lastname', i.lastname,
            'email', i.email,
            'inviter_display_name', u.display_name,
            'granted_invitation_quota', i.granted_invitation_quota,
            'moderation_note', i.moderation_note
        )
        FROM invitations i
        JOIN users u ON u.id = i.inviter_user_id
        WHERE i.token = _token
    ), jsonb_build_object('found', false));
$$;

COMMENT ON FUNCTION get_invitation_accept_page_data(text)
    IS 'Returns the public fields of one invitation by token, or found=false, as one JSONB document.';

-- Accepts one invitation: creates the account with the granted quota and the
-- language chosen on the page, marks the invitation accepted and returns the
-- new user. Only an approved invitation in the pending state can be accepted.
-- Used by route: src/routes/(public)/invitations/accept/[token]/+page.server.js
CREATE OR REPLACE FUNCTION accept_invitation(
    _token text,
    _user_id text,
    _email text,
    _display_name text,
    _password_hash text,
    _locale text
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    _invitation invitations%ROWTYPE;
    _status text;
    _account_email text;
    _account_display_name text;
BEGIN
    SELECT *
    INTO _invitation
    FROM invitations
    WHERE token = _token
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_token');
    END IF;

    _status := invitation_status(
        _invitation.accepted_at,
        _invitation.revoked_at,
        _invitation.rejected_at,
        _invitation.approved_at,
        _invitation.expires_at,
        _invitation.moderation_expires_at
    );

    IF _status <> 'pending' THEN
        RETURN jsonb_build_object('ok', false, 'reason', _status);
    END IF;

    _account_email := BTRIM(_email);
    _account_display_name := BTRIM(_display_name);

    IF _invitation.email IS NOT NULL
       AND lower(_account_email) <> lower(_invitation.email) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'email_mismatch');
    END IF;

    IF _invitation.email IS NOT NULL THEN
        _account_email := _invitation.email;
    END IF;

    IF _account_email IS NULL OR _account_email = '' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'email_required');
    END IF;

    IF _account_display_name IS NULL OR _account_display_name = '' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'display_name_required');
    END IF;

    IF EXISTS (SELECT 1 FROM users WHERE lower(email) = lower(_account_email)) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'email_taken');
    END IF;

    BEGIN
        INSERT INTO users (
            id,
            email,
            display_name,
            password_hash,
            locale,
            invitation_quota,
            consent_welcome_completed_at
        )
        VALUES (
            _user_id,
            _account_email,
            _account_display_name,
            _password_hash,
            _locale,
            _invitation.granted_invitation_quota,
            NULL
        );
    EXCEPTION WHEN unique_violation THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'email_taken');
    END;

    UPDATE invitations
    SET accepted_at = now(),
        accepted_user_id = _user_id
    WHERE id = _invitation.id;

    RETURN jsonb_build_object(
        'ok', true,
        'user', jsonb_build_object(
            'id', _user_id,
            'email', _account_email,
            'display_name', _account_display_name,
            'locale', _locale
        )
    );
END;
$$;

COMMENT ON FUNCTION accept_invitation(text, text, text, text, text, text)
    IS 'Creates the invited account with the chosen language and marks the invitation accepted; returns ok=false with a stable reason when refused.';

-- Admin moderation queue.
-- Used by route: src/routes/(private)/admin/invitations/+page.server.js
-- Used by route: src/routes/(api)/api/v1/admin/invitations/+server.js
CREATE OR REPLACE FUNCTION get_admin_invitations_page_data(_limit integer, _offset integer)
RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH awaiting AS (
        SELECT
            i.id,
            i.firstname,
            i.lastname,
            i.email,
            i.phone,
            i.locale,
            i.granted_invitation_quota,
            i.email_requested,
            i.moderator_message,
            i.created_at,
            i.moderation_expires_at,
            u.id AS inviter_user_id,
            u.display_name AS inviter_display_name,
            u.email AS inviter_email
        FROM invitations i
        JOIN users u ON u.id = i.inviter_user_id
        WHERE invitation_status(
            i.accepted_at,
            i.revoked_at,
            i.rejected_at,
            i.approved_at,
            i.expires_at,
            i.moderation_expires_at
        ) = 'awaiting_moderation'
        ORDER BY i.created_at, i.id
        LIMIT _limit
        OFFSET _offset
    ),
    total AS (
        SELECT count(*)::int AS n
        FROM invitations i
        WHERE invitation_status(
            i.accepted_at,
            i.revoked_at,
            i.rejected_at,
            i.approved_at,
            i.expires_at,
            i.moderation_expires_at
        ) = 'awaiting_moderation'
    ),
    processed AS (
        SELECT
            i.id,
            i.firstname,
            i.lastname,
            i.email,
            i.phone,
            i.locale,
            i.granted_invitation_quota,
            i.email_requested,
            i.moderator_message,
            i.created_at,
            i.approved_at,
            i.rejected_at,
            i.moderation_note,
            CASE WHEN i.rejected_at IS NOT NULL THEN 'rejected' ELSE 'approved' END AS decision,
            u.display_name AS inviter_display_name,
            moderator.display_name AS moderator_display_name
        FROM invitations i
        JOIN users u ON u.id = i.inviter_user_id
        LEFT JOIN users moderator ON moderator.id = i.moderated_by_user_id
        WHERE i.approved_at IS NOT NULL OR i.rejected_at IS NOT NULL
        ORDER BY COALESCE(i.rejected_at, i.approved_at) DESC, i.id DESC
        LIMIT _limit
    )
    SELECT jsonb_build_object(
        'invitations', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', a.id,
                'firstname', a.firstname,
                'lastname', a.lastname,
                'email', a.email,
                'phone', a.phone,
                'locale', a.locale,
                'granted_invitation_quota', a.granted_invitation_quota,
                'email_requested', a.email_requested,
                'moderator_message', a.moderator_message,
                'created_at', to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'moderation_expires_at', to_char(a.moderation_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'inviter_user_id', a.inviter_user_id,
                'inviter_display_name', a.inviter_display_name,
                'inviter_email', a.inviter_email
            ) ORDER BY a.created_at, a.id)
            FROM awaiting a
        ), '[]'::jsonb),
        'history', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', p.id,
                'firstname', p.firstname,
                'lastname', p.lastname,
                'email', p.email,
                'phone', p.phone,
                'locale', p.locale,
                'granted_invitation_quota', p.granted_invitation_quota,
                'email_requested', p.email_requested,
                'moderator_message', p.moderator_message,
                'created_at', to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'approved_at', to_char(p.approved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'rejected_at', to_char(p.rejected_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'moderation_note', p.moderation_note,
                'decision', p.decision,
                'inviter_display_name', p.inviter_display_name,
                'moderator_display_name', p.moderator_display_name
            ) ORDER BY COALESCE(p.rejected_at, p.approved_at) DESC, p.id DESC)
            FROM processed p
        ), '[]'::jsonb),
        'total', (SELECT n FROM total)
    );
$$;

COMMENT ON FUNCTION get_admin_invitations_page_data(integer, integer)
    IS 'Returns the invitation moderation queue, the processed invitations with their moderator, and the queue total as one JSONB document.';

-- Approves one waiting invitation and starts the link validity. The returned
-- inviter fields let the caller send the approval notification. The external
-- email effects stay in the application, after this transaction.
-- Used by route: src/routes/(private)/admin/invitations/+page.server.js
-- Used by route: src/routes/(api)/api/v1/admin/invitations/[id]/approve/+server.js
CREATE OR REPLACE FUNCTION approve_invitation(_invitation_id bigint, _moderator_user_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    _invitation invitations%ROWTYPE;
    _inviter users%ROWTYPE;
    _status text;
BEGIN
    SELECT *
    INTO _invitation
    FROM invitations
    WHERE id = _invitation_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
    END IF;

    _status := invitation_status(
        _invitation.accepted_at,
        _invitation.revoked_at,
        _invitation.rejected_at,
        _invitation.approved_at,
        _invitation.expires_at,
        _invitation.moderation_expires_at
    );

    IF _status <> 'awaiting_moderation' THEN
        RETURN jsonb_build_object('ok', false, 'reason', _status);
    END IF;

    UPDATE invitations
    SET approved_at = now(),
        expires_at = now() + interval '15 days',
        moderation_expires_at = NULL,
        moderated_by_user_id = _moderator_user_id
    WHERE id = _invitation.id
    RETURNING * INTO _invitation;

    SELECT *
    INTO _inviter
    FROM users
    WHERE id = _invitation.inviter_user_id;

    RETURN jsonb_build_object(
        'ok', true,
        'invitation', jsonb_build_object(
            'id', _invitation.id,
            'token', _invitation.token,
            'firstname', _invitation.firstname,
            'lastname', _invitation.lastname,
            'email', _invitation.email,
            'locale', _invitation.locale,
            'email_requested', _invitation.email_requested,
            'expires_at', to_char(_invitation.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        ),
        'inviter', jsonb_build_object(
            'id', _inviter.id,
            'email', _inviter.email,
            'locale', _inviter.locale,
            'display_name', _inviter.display_name
        )
    );
END;
$$;

COMMENT ON FUNCTION approve_invitation(bigint, text)
    IS 'Approves one waiting invitation, records the moderator and starts its 15-day link validity; returns the invitation and inviter fields needed for the emails.';

-- Rejects one waiting invitation. The note is shown to the inviter and the
-- quota slot is freed.
-- Used by route: src/routes/(private)/admin/invitations/+page.server.js
-- Used by route: src/routes/(api)/api/v1/admin/invitations/[id]/reject/+server.js
CREATE OR REPLACE FUNCTION reject_invitation(_invitation_id bigint, _note text, _moderator_user_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    _invitation invitations%ROWTYPE;
    _status text;
BEGIN
    SELECT *
    INTO _invitation
    FROM invitations
    WHERE id = _invitation_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
    END IF;

    _status := invitation_status(
        _invitation.accepted_at,
        _invitation.revoked_at,
        _invitation.rejected_at,
        _invitation.approved_at,
        _invitation.expires_at,
        _invitation.moderation_expires_at
    );

    IF _status <> 'awaiting_moderation' THEN
        RETURN jsonb_build_object('ok', false, 'reason', _status);
    END IF;

    UPDATE invitations
    SET rejected_at = now(),
        moderation_note = NULLIF(BTRIM(_note), ''),
        moderation_expires_at = NULL,
        moderated_by_user_id = _moderator_user_id
    WHERE id = _invitation.id
    RETURNING * INTO _invitation;

    RETURN jsonb_build_object(
        'ok', true,
        'invitation', jsonb_build_object(
            'id', _invitation.id,
            'firstname', _invitation.firstname,
            'lastname', _invitation.lastname,
            'moderation_note', _invitation.moderation_note
        )
    );
END;
$$;

COMMENT ON FUNCTION reject_invitation(bigint, text, text)
    IS 'Rejects one waiting invitation, records the moderator, stores the optional reason and frees its quota slot.';

-- ─────────────────────────────────────────────────────────────────────────────

-- ─────────────────────────────────────────────────────────────────────────────
-- Consent collection
-- ─────────────────────────────────────────────────────────────────────────────

-- Reloaded on every migrate; the migration 00040_consent.sql creates the trigger.
CREATE OR REPLACE FUNCTION trigger_consent_config_versions_after_insert_notify()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_notify('consent_config_changed', NEW.fingerprint);
    RETURN NEW;
END;
$$;

-- The current configuration. The loader calls it at boot, after a notification
-- and when its safety TTL expires.
CREATE OR REPLACE FUNCTION get_consent_config()
RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    SELECT COALESCE((
        SELECT jsonb_build_object(
            'revision', to_char(revision AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'fingerprint', fingerprint,
            'document', document,
            'appliedAt', to_char(applied_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        )
        FROM consent_config_versions
        ORDER BY id DESC
        LIMIT 1
    ), 'null'::jsonb);
$$;

COMMENT ON FUNCTION get_consent_config()
    IS 'Returns the latest consent configuration as {revision, fingerprint, document, appliedAt}, or JSON null.';

-- The document already contains the per-consent availableAt merged by the sync.
-- A configuration is current when its fingerprint differs from the latest row.
-- The table lock serializes concurrent syncs (two replicas booting, a retry) so
-- the same content cannot be inserted twice. The trigger notifies listeners.
-- Used by route: src/routes/(api)/api/v1/admin/consents/+server.js
CREATE OR REPLACE FUNCTION sync_consent_config(
    _revision timestamp with time zone,
    _fingerprint text,
    _document jsonb
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    current_row consent_config_versions;
    inserted_row consent_config_versions;
    changed boolean := false;
BEGIN
    LOCK TABLE consent_config_versions IN SHARE ROW EXCLUSIVE MODE;

    SELECT * INTO current_row
    FROM consent_config_versions
    ORDER BY id DESC
    LIMIT 1;

    IF current_row.fingerprint IS DISTINCT FROM _fingerprint THEN
        INSERT INTO consent_config_versions (revision, fingerprint, document)
        VALUES (_revision, _fingerprint, _document)
        RETURNING * INTO inserted_row;

        changed := true;
        current_row := inserted_row;

        DELETE FROM consent_activity ca
        WHERE NOT EXISTS (
            SELECT 1
            FROM jsonb_array_elements(_document->'consents') AS c
            WHERE c->>'id' = ca.consent_id
              AND (c->>'version')::integer = ca.consent_version
        );
    END IF;

    RETURN jsonb_build_object(
        'changed', changed,
        'revision', to_char(current_row.revision AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'fingerprint', current_row.fingerprint,
        'appliedAt', to_char(current_row.applied_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    );
END;
$$;

COMMENT ON FUNCTION sync_consent_config(timestamp with time zone, text, jsonb)
    IS 'Inserts one consent configuration atomically, notifies listeners and deletes connection counters for removed consent versions; returns {changed, revision, fingerprint, appliedAt}.';

-- Internal state of one user for every configured consent. The page functions,
-- the gate summary and the effective contract all read this one document.
CREATE OR REPLACE FUNCTION get_user_consent_details(_user_id text, _locale text)
RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH current_config AS (
        SELECT document
        FROM consent_config_versions
        ORDER BY id DESC
        LIMIT 1
    ),
    consents AS (
        SELECT consent, ordinality
        FROM current_config,
             jsonb_array_elements(current_config.document->'consents') WITH ORDINALITY AS c(consent, ordinality)
    ),
    answers AS (
        SELECT DISTINCT ON (statement_id)
            statement_id,
            statement_version,
            statement_fingerprint,
            config_revision,
            kind,
            accepted,
            option_id,
            answered_at
        FROM consent_answers
        WHERE user_id = _user_id
        ORDER BY statement_id, answered_at DESC, id DESC
    ),
    activity AS (
        SELECT consent_id, consent_version, connection_count
        FROM consent_activity
        WHERE user_id = _user_id
    ),
    states AS (
        SELECT
            c.consent,
            c.ordinality,
            c.consent->>'id' AS consent_id,
            (c.consent->>'version')::integer AS consent_version,
            c.consent->>'kind' AS kind,
            (c.consent->'required')::boolean AS required,
            COALESCE((c.consent->'refusalBlocks')::boolean, false) AS refusal_blocks,
            NULLIF(c.consent->'grace', 'null'::jsonb) AS grace,
            c.consent->>'default' AS default_value,
            c.consent->>'availableAt' AS available_at,
            a.statement_version AS answer_version,
            a.statement_fingerprint AS answer_fingerprint,
            a.config_revision AS answer_revision,
            a.accepted AS answer_accepted,
            a.option_id AS answer_option_id,
            a.answered_at AS answered_at,
            COALESCE(act.connection_count, 0) AS connection_count
        FROM consents c
        LEFT JOIN answers a ON a.statement_id = c.consent->>'id'
        LEFT JOIN activity act
            ON act.consent_id = c.consent->>'id'
           AND act.consent_version = (c.consent->>'version')::integer
    ),
    computed AS (
        SELECT
            s.*,
            (s.answer_version = s.consent_version) AS answered,
            CASE WHEN s.answer_version = s.consent_version THEN s.answer_accepted END AS current_accepted,
            CASE WHEN s.answer_version = s.consent_version THEN s.answer_option_id END AS current_option_id,
            CASE
                WHEN s.grace IS NULL THEN false
                WHEN s.grace->>'kind' = 'days' THEN
                    now() >= (s.available_at::timestamptz
                              + ((s.grace->>'days')::integer || ' days')::interval)
                WHEN s.grace->>'kind' = 'connections' THEN
                    s.connection_count > (s.grace->>'connections')::integer
                ELSE false
            END AS grace_reached
        FROM states s
    ),
    classified AS (
        SELECT
            c.*,
            CASE
                WHEN c.answered AND c.kind = 'boolean' AND c.refusal_blocks
                     AND c.current_accepted IS NOT TRUE THEN 'refused'
                WHEN c.answered THEN 'answered'
                WHEN c.required AND (c.grace IS NULL OR c.grace_reached) THEN 'mandatory'
                WHEN c.required THEN 'pending'
                ELSE 'optional'
            END AS state
        FROM computed c
    )
    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'id', consent_id,
            'version', consent_version,
            'kind', kind,
            'required', required,
            'refusalBlocks', refusal_blocks,
            'state', state,
            'value', CASE
                WHEN state IN ('answered', 'refused') THEN
                    CASE
                        WHEN kind = 'boolean' THEN
                            CASE WHEN current_accepted THEN 'accepted' ELSE 'refused' END
                        ELSE current_option_id
                    END
                WHEN state IN ('pending', 'optional') THEN default_value
                ELSE NULL
            END,
            'source', CASE
                WHEN state IN ('answered', 'refused') THEN 'answer'
                WHEN state IN ('pending', 'optional') THEN 'default'
                ELSE 'none'
            END,
            'default', default_value,
            'defaultLabel', CASE
                WHEN default_value IS NULL THEN NULL
                WHEN kind = 'boolean' THEN default_value
                ELSE COALESCE((
                    SELECT COALESCE(option->'label'->>_locale, option->'label'->>'en')
                    FROM jsonb_array_elements(COALESCE(consent->'options', '[]'::jsonb)) AS option
                    WHERE option->>'id' = default_value
                ), default_value)
            END,
            'grace', grace,
            'pendingUntil', CASE
                WHEN state = 'pending' AND grace->>'kind' = 'days' THEN
                    to_char(
                        (available_at::timestamptz
                         + ((grace->>'days')::integer || ' days')::interval) AT TIME ZONE 'UTC',
                        'YYYY-MM-DD"T"HH24:MI:SS"Z"'
                    )
                ELSE NULL
            END,
            'remainingConnections', CASE
                WHEN state = 'pending' AND grace->>'kind' = 'connections' THEN
                    GREATEST((grace->>'connections')::integer - connection_count, 0)
                ELSE NULL
            END,
            'answer', CASE WHEN answered THEN jsonb_build_object(
                'value', CASE
                    WHEN kind = 'boolean' THEN
                        CASE WHEN answer_accepted THEN 'accepted' ELSE 'refused' END
                    ELSE answer_option_id
                END,
                'version', answer_version,
                'contentFingerprint', answer_fingerprint,
                'configRevision', to_char(answer_revision AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'answeredAt', to_char(answered_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            ) ELSE NULL END,
            'contentFingerprint', consent->>'contentFingerprint',
            'availableAt', CASE
                WHEN available_at IS NOT NULL THEN
                    to_char(available_at::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                ELSE NULL
            END,
            'title', COALESCE(consent->'title'->>_locale, consent->'title'->>'en'),
            'description', COALESCE(consent->'description'->>_locale, consent->'description'->>'en'),
            'document', CASE
                WHEN consent->'document' IS NULL OR consent->'document' = 'null'::jsonb THEN NULL
                ELSE jsonb_build_object(
                    'url', consent->'document'->>'url',
                    'label', COALESCE(consent->'document'->'label'->>_locale, consent->'document'->'label'->>'en')
                )
            END,
            'options', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'id', option->>'id',
                    'label', COALESCE(option->'label'->>_locale, option->'label'->>'en')
                ) ORDER BY ordinality)
                FROM jsonb_array_elements(COALESCE(consent->'options', '[]'::jsonb)) WITH ORDINALITY AS o(option, ordinality)
            ), '[]'::jsonb)
        )
        ORDER BY ordinality
    ), '[]'::jsonb)
    FROM classified;
$$;

COMMENT ON FUNCTION get_user_consent_details(text, text)
    IS 'Internal document: every configured consent for one user with its state, effective value, default, grace details and resolved labels.';

-- The /consent page: the current configuration revision, the form token (the
-- consent versions only, per the chosen freshness rule) and the full details.
-- Used by route: src/routes/(consent)/consent/+page.server.js
CREATE OR REPLACE FUNCTION get_consent_page_data(_user_id text, _locale text)
RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH current_config AS (
        SELECT revision, fingerprint, document
        FROM consent_config_versions
        ORDER BY id DESC
        LIMIT 1
    )
    SELECT jsonb_build_object(
        'revision', to_char((SELECT revision FROM current_config) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'fingerprint', (SELECT fingerprint FROM current_config),
        'consentsFingerprint', (SELECT document->>'consentsFingerprint' FROM current_config),
        'consents', get_user_consent_details(_user_id, _locale)
    );
$$;

COMMENT ON FUNCTION get_consent_page_data(text, text)
    IS 'Returns the /consent page document: configuration revision, form token and every consent with its state.';

-- The /my/consents page: the same details plus the append-only answer history.
-- Used by route: src/routes/(private)/my/consents/+page.server.js
CREATE OR REPLACE FUNCTION get_user_consents_page_data(_user_id text, _locale text)
RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH current_config AS (
        SELECT revision, document
        FROM consent_config_versions
        ORDER BY id DESC
        LIMIT 1
    ),
    history AS (
        SELECT
            statement_id,
            statement_version,
            statement_fingerprint,
            config_revision,
            kind,
            accepted,
            option_id,
            answered_at
        FROM consent_answers
        WHERE user_id = _user_id
        ORDER BY answered_at DESC, id DESC
        LIMIT 200
    )
    SELECT jsonb_build_object(
        'revision', to_char((SELECT revision FROM current_config) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'consentsFingerprint', (SELECT document->>'consentsFingerprint' FROM current_config),
        'consents', get_user_consent_details(_user_id, _locale),
        'history', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'statementId', statement_id,
                'statementVersion', statement_version,
                'statementFingerprint', statement_fingerprint,
                'configRevision', to_char(config_revision AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'kind', kind,
                'accepted', accepted,
                'optionId', option_id,
                'answeredAt', to_char(answered_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            ) ORDER BY answered_at DESC)
            FROM history
        ), '[]'::jsonb)
    );
$$;

COMMENT ON FUNCTION get_user_consents_page_data(text, text)
    IS 'Returns the /my/consents page document: the configuration revision, the form token, the current state of every consent and the last 200 answers.';

-- The contract exposed to consuming pages and jobs. A downstream page function
-- calls it directly and gets one consent, not the whole configuration.
CREATE OR REPLACE FUNCTION get_user_effective_consent(_user_id text, _consent_id text, _locale text)
RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    SELECT COALESCE((
        SELECT value
        FROM jsonb_array_elements(get_user_consent_details(_user_id, _locale)) AS d(value)
        WHERE value->>'id' = _consent_id
    ), 'null'::jsonb);
$$;

COMMENT ON FUNCTION get_user_effective_consent(text, text, text)
    IS 'Returns one consent for one user: state, effective value, source, default, grace, answer and labels. The contract for consuming pages and jobs.';

-- The hook, the banner and the OPDS check summary. The details are not
-- returned: the page that displays them calls its own page function.
CREATE OR REPLACE FUNCTION get_consent_gate_state(_user_id text, _locale text)
RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    WITH details AS (
        SELECT value, ordinality
        FROM jsonb_array_elements(get_user_consent_details(_user_id, _locale))
             WITH ORDINALITY AS d(value, ordinality)
    ),
    pending AS (
        SELECT value, ordinality
        FROM details
        WHERE value->>'state' = 'pending'
    ),
    nearest AS (
        SELECT value
        FROM pending
        ORDER BY ordinality
        LIMIT 1
    )
    SELECT jsonb_build_object(
        'blocking', EXISTS (
            SELECT 1 FROM details
            WHERE value->>'state' IN ('mandatory', 'refused')
        ),
        'pendingCount', (SELECT count(*)::integer FROM pending),
        'nearest', COALESCE((
            SELECT jsonb_build_object(
                'kind', value->'grace'->>'kind',
                'until', value->>'pendingUntil',
                'remainingConnections', (value->>'remainingConnections')::integer,
                'defaultLabel', value->>'defaultLabel'
            )
            FROM nearest
        ), 'null'::jsonb)
    );
$$;

COMMENT ON FUNCTION get_consent_gate_state(text, text)
    IS 'Returns the hook, banner and OPDS summary for one user: blocking, pendingCount and the first pending consent grace.';

-- Prunes activity rows that a new access_visibility answer no longer allows.
-- The trigger is declared on consent_answers by migration 00045.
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

COMMENT ON FUNCTION trigger_consent_answers_after_insert_prune_activity()
    IS 'Prunes activity_visits, activity_presence and activity_days when an access_visibility answer is lowered or withdrawn.';

-- Returns the last days of presence as one JSON array of days. Each day holds
-- merged 15-minute ranges in minutes from midnight (Europe/Paris). The range
-- grouping relies on the alignment check on activity_presence.bucket_start.
CREATE OR REPLACE FUNCTION get_user_presence_days(
    _user_id text,
    _days integer
) RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
    WITH bounds AS (
        SELECT
            ((now() AT TIME ZONE 'Europe/Paris')::date - (_days - 1))::timestamp
                AT TIME ZONE 'Europe/Paris' AS window_start,
            (now() AT TIME ZONE 'Europe/Paris')::date AS today
    ),
    buckets AS (
        SELECT DISTINCT
            (p.bucket_start AT TIME ZONE 'Europe/Paris')::date AS day,
            (EXTRACT(EPOCH FROM (
                (p.bucket_start AT TIME ZONE 'Europe/Paris')
                - date_trunc('day', p.bucket_start AT TIME ZONE 'Europe/Paris')
            )) / 60)::integer AS minute
        FROM activity_presence p
        JOIN activity_visits v ON v.id = p.visit_id
        CROSS JOIN bounds b
        WHERE v.user_id = _user_id
          AND p.bucket_start >= b.window_start
          AND p.bucket_start < ((b.today + 1)::timestamp AT TIME ZONE 'Europe/Paris')
    ),
    numbered AS (
        SELECT
            day,
            minute,
            minute - 15 * row_number() OVER (PARTITION BY day ORDER BY minute) AS grp
        FROM buckets
    ),
    ranges AS (
        SELECT
            day,
            min(minute)::integer AS from_minute,
            (max(minute) + 15)::integer AS to_minute
        FROM numbered
        GROUP BY day, grp
    ),
    days AS (
        SELECT b.today - g.i AS day
        FROM bounds b, generate_series(0, _days - 1) AS g(i)
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'day', to_char(d.day, 'YYYY-MM-DD'),
        'segments', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'from', r.from_minute,
                'to', r.to_minute
            ) ORDER BY r.from_minute)
            FROM ranges r
            WHERE r.day = d.day
        ), '[]'::jsonb)
    ) ORDER BY d.day DESC), '[]'::jsonb)
    FROM days d;
$$;

COMMENT ON FUNCTION get_user_presence_days(text, integer)
    IS 'Internal helper: the last _days days with their merged 15-minute presence ranges in Europe/Paris, as one JSON array.';

-- Returns the two most frequent two-hour presence slots over the last _days
-- days. Each slot counts the number of distinct active days, not buckets.
CREATE OR REPLACE FUNCTION get_user_habitual_slots(
    _user_id text,
    _days integer
) RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
    WITH bounds AS (
        SELECT
            ((now() AT TIME ZONE 'Europe/Paris')::date - (_days - 1))::timestamp
                AT TIME ZONE 'Europe/Paris' AS window_start
    ),
    slots AS (
        SELECT
            ((EXTRACT(HOUR FROM p.bucket_start AT TIME ZONE 'Europe/Paris')::integer) / 2) * 2 AS from_hour,
            count(DISTINCT (p.bucket_start AT TIME ZONE 'Europe/Paris')::date)::integer AS active_days
        FROM activity_presence p
        JOIN activity_visits v ON v.id = p.visit_id
        CROSS JOIN bounds b
        WHERE v.user_id = _user_id
          AND p.bucket_start >= b.window_start
        GROUP BY 1
    ),
    top_slots AS (
        SELECT from_hour, active_days
        FROM slots
        ORDER BY active_days DESC, from_hour ASC
        LIMIT 2
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'fromHour', from_hour,
        'toHour', from_hour + 2,
        'days', active_days
    ) ORDER BY active_days DESC, from_hour ASC), '[]'::jsonb)
    FROM top_slots;
$$;

COMMENT ON FUNCTION get_user_habitual_slots(text, integer)
    IS 'Internal helper: the two most frequent two-hour presence slots over the last _days days, with the number of active days.';

-- Shared by the admin user page and the user own activity page. The consent
-- level decides which sections contain data; a daily or none account gets no
-- visits, presence or habitual slots.
CREATE OR REPLACE FUNCTION get_user_activity_details(
    _user_id text,
    _from timestamp with time zone,
    _to timestamp with time zone
) RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
    WITH consent_doc AS (
        SELECT get_user_effective_consent(_user_id, 'access_visibility', 'en') AS doc
    ),
    level AS (
        SELECT COALESCE(doc->>'value', 'none') AS value
        FROM consent_doc
    ),
    visits AS (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'startedAt', to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'lastSeenAt', to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'durationSeconds', EXTRACT(EPOCH FROM (last_seen_at - started_at))::integer
        ) ORDER BY started_at DESC), '[]'::jsonb) AS data
        FROM (
            SELECT started_at, last_seen_at
            FROM activity_visits
            WHERE user_id = _user_id
              AND started_at >= _from
              AND started_at <= _to
            ORDER BY started_at DESC
            LIMIT 50
        ) v
    ),
    days AS (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'day', to_char(day, 'YYYY-MM-DD'),
            'visitCount', visit_count
        ) ORDER BY day DESC), '[]'::jsonb) AS data
        FROM (
            SELECT day, visit_count
            FROM activity_days
            WHERE user_id = _user_id
              AND day >= (_from AT TIME ZONE 'Europe/Paris')::date
              AND day <= (_to AT TIME ZONE 'Europe/Paris')::date
            ORDER BY day DESC
            LIMIT 400
        ) d
    )
    SELECT jsonb_build_object(
        'consent', jsonb_build_object(
            'state', COALESCE((SELECT doc->>'state' FROM consent_doc), 'optional'),
            'value', (SELECT value FROM level),
            'source', COALESCE((SELECT doc->>'source' FROM consent_doc), 'none'),
            'answeredAt', (SELECT doc->'answer'->>'answeredAt' FROM consent_doc),
            'version', (SELECT doc->'answer'->>'version' FROM consent_doc)
        ),
        'visits', CASE
            WHEN (SELECT value FROM level) = 'precise' THEN (SELECT data FROM visits)
            ELSE '[]'::jsonb
        END,
        'presenceDays', CASE
            WHEN (SELECT value FROM level) = 'precise' THEN get_user_presence_days(_user_id, 14)
            ELSE '[]'::jsonb
        END,
        'habitualSlots', CASE
            WHEN (SELECT value FROM level) = 'precise' THEN get_user_habitual_slots(_user_id, 30)
            ELSE '[]'::jsonb
        END,
        'days', CASE
            WHEN (SELECT value FROM level) IN ('precise', 'daily') THEN (SELECT data FROM days)
            ELSE '[]'::jsonb
        END
    );
$$;

COMMENT ON FUNCTION get_user_activity_details(text, timestamp with time zone, timestamp with time zone)
    IS 'Internal helper: the consent-gated activity document for one user: consent summary, recent visits, 14-day presence, habitual slots and daily counts.';

-- Used by route: src/routes/(private)/admin/users/[id]/activity/+page.server.js
-- The function is VOLATILE because it records the administrator consultation
-- in activity_admin_views (except when the administrator opens their own page).
CREATE OR REPLACE FUNCTION get_admin_user_activity_page_data(
    _admin_user_id text,
    _target_user_id text,
    _from timestamp with time zone,
    _to timestamp with time zone
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
AS $$
DECLARE
    target users%ROWTYPE;
    details jsonb;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM users
        WHERE id = _admin_user_id
          AND is_admin
    ) THEN
        RETURN jsonb_build_object('forbidden', true);
    END IF;

    SELECT * INTO target
    FROM users
    WHERE id = _target_user_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('forbidden', false, 'found', false);
    END IF;

    IF _admin_user_id <> _target_user_id THEN
        INSERT INTO activity_admin_views (
            admin_user_id,
            target_user_id,
            viewed_on,
            view_count
        )
        VALUES (
            _admin_user_id,
            _target_user_id,
            (now() AT TIME ZONE 'Europe/Paris')::date,
            1
        )
        ON CONFLICT (admin_user_id, target_user_id, viewed_on)
        DO UPDATE SET view_count = activity_admin_views.view_count + 1;
    END IF;

    details := get_user_activity_details(_target_user_id, _from, _to);

    RETURN details || jsonb_build_object(
        'forbidden', false,
        'found', true,
        'target', jsonb_build_object(
            'id', target.id,
            'email', target.email,
            'display_name', target.display_name,
            'is_active', target.is_active,
            'is_admin', target.is_admin,
            'created_at', to_char(target.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        )
    );
END;
$$;

COMMENT ON FUNCTION get_admin_user_activity_page_data(text, text, timestamp with time zone, timestamp with time zone)
    IS 'Returns the admin user activity page document for the last 30 days plus target identity and consent state; records the consultation in activity_admin_views when the admin is not the target.';

-- Used by route: src/routes/(private)/my/activity/+page.server.js
CREATE OR REPLACE FUNCTION get_my_activity_page_data(_user_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
    WITH details AS (
        SELECT get_user_activity_details(_user_id, now() - interval '30 days', now()) AS doc
    ),
    admin_views AS (
        SELECT
            v.viewed_on,
            v.view_count,
            u.display_name,
            u.email
        FROM activity_admin_views v
        JOIN users u ON u.id = v.admin_user_id
        WHERE v.target_user_id = _user_id
        ORDER BY v.viewed_on DESC, u.email
        LIMIT 100
    )
    SELECT doc || jsonb_build_object(
        'adminViews', jsonb_build_object(
            'total', COALESCE((
                SELECT sum(view_count)::integer
                FROM activity_admin_views
                WHERE target_user_id = _user_id
            ), 0),
            'rows', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'viewedOn', to_char(viewed_on, 'YYYY-MM-DD'),
                    'viewCount', view_count,
                    'adminName', display_name,
                    'adminEmail', email
                ) ORDER BY viewed_on DESC, email)
                FROM admin_views
            ), '[]'::jsonb)
        )
    )
    FROM details;
$$;

COMMENT ON FUNCTION get_my_activity_page_data(text)
    IS 'Returns the user own activity document for the last 30 days plus the administrator consultations of their activity page.';

-- Used by route: src/routes/(private)/admin/activity/+page.server.js
-- Active accounts and coverage come from the effective access_visibility value.
-- The hour heatmap omits cells with fewer than 3 distinct accounts.
CREATE OR REPLACE FUNCTION get_admin_activity_page_data(
    _admin_user_id text,
    _from timestamp with time zone,
    _to timestamp with time zone
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    today_paris date;
    result jsonb;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM users
        WHERE id = _admin_user_id
          AND is_admin
    ) THEN
        RETURN jsonb_build_object('forbidden', true);
    END IF;

    today_paris := (now() AT TIME ZONE 'Europe/Paris')::date;

    WITH active_users AS (
        SELECT
            u.id,
            COALESCE(c.doc->>'value', 'none') AS level
        FROM users u
        LEFT JOIN LATERAL (
            SELECT get_user_effective_consent(u.id, 'access_visibility', 'en') AS doc
        ) c ON true
        WHERE u.is_active
    ),
    coverage AS (
        SELECT
            count(*) FILTER (WHERE level = 'precise')::integer AS precise,
            count(*) FILTER (WHERE level = 'daily')::integer AS daily,
            count(*) FILTER (WHERE level NOT IN ('precise', 'daily'))::integer AS none,
            count(*)::integer AS total
        FROM active_users
    ),
    active_counts AS (
        SELECT
            count(DISTINCT ad.user_id) FILTER (WHERE ad.day = today_paris)::integer AS today,
            count(DISTINCT ad.user_id) FILTER (WHERE ad.day >= today_paris - 6)::integer AS week,
            count(DISTINCT ad.user_id) FILTER (WHERE ad.day >= today_paris - 29)::integer AS month
        FROM activity_days ad
        JOIN active_users au ON au.id = ad.user_id
        WHERE au.level IN ('precise', 'daily')
    ),
    daily_days AS (
        SELECT today_paris - g.i AS day
        FROM generate_series(0, 13) AS g(i)
    ),
    daily_counts AS (
        SELECT ad.day, count(*)::integer AS n
        FROM activity_days ad
        JOIN active_users au ON au.id = ad.user_id
        WHERE au.level IN ('precise', 'daily')
          AND ad.day >= today_paris - 13
          AND ad.day <= today_paris
        GROUP BY ad.day
    ),
    daily_active AS (
        SELECT jsonb_agg(jsonb_build_object(
            'day', to_char(d.day, 'YYYY-MM-DD'),
            'count', COALESCE(c.n, 0)
        ) ORDER BY d.day) AS data
        FROM daily_days d
        LEFT JOIN daily_counts c ON c.day = d.day
    ),
    precise_visits AS (
        SELECT
            v.user_id,
            EXTRACT(EPOCH FROM (v.last_seen_at - v.started_at))::bigint AS duration
        FROM activity_visits v
        JOIN active_users au ON au.id = v.user_id AND au.level = 'precise'
        WHERE v.started_at >= _from
          AND v.started_at <= _to
    ),
    visit_stats AS (
        SELECT
            count(*)::integer AS count,
            COALESCE(ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY duration))::bigint, 0) AS median_seconds,
            COALESCE(sum(duration), 0)::bigint AS total_seconds
        FROM precise_visits
    ),
    duration_buckets AS (
        SELECT
            CASE
                WHEN duration < 120 THEN 'under_2'
                WHEN duration < 600 THEN '2_10'
                WHEN duration < 1800 THEN '10_30'
                WHEN duration < 3600 THEN '30_60'
                ELSE 'over_60'
            END AS key
        FROM precise_visits
    ),
    bucket_totals AS (
        SELECT key, count(*)::integer AS count
        FROM duration_buckets
        GROUP BY key
    ),
    bucket_keys AS (
        SELECT * FROM (VALUES
            ('under_2', 1),
            ('2_10', 2),
            ('10_30', 3),
            ('30_60', 4),
            ('over_60', 5)
        ) AS k(key, ord)
    ),
    distribution AS (
        SELECT jsonb_agg(jsonb_build_object(
            'key', k.key,
            'count', COALESCE(b.count, 0)
        ) ORDER BY k.ord) AS data
        FROM bucket_keys k
        LEFT JOIN bucket_totals b ON b.key = k.key
    ),
    period_days AS (
        SELECT ad.user_id, sum(ad.visit_count)::integer AS visits
        FROM activity_days ad
        JOIN active_users au ON au.id = ad.user_id
        WHERE au.level IN ('precise', 'daily')
          AND ad.day >= (_from AT TIME ZONE 'Europe/Paris')::date
          AND ad.day <= (_to AT TIME ZONE 'Europe/Paris')::date
        GROUP BY ad.user_id
    ),
    frequency AS (
        SELECT
            count(*)::integer AS active_users,
            COALESCE(ROUND(avg(visits), 2), 0) AS average_visits,
            count(*) FILTER (WHERE visits = 1)::integer AS one_visit_users,
            count(*) FILTER (WHERE visits >= 3)::integer AS three_plus_users
        FROM period_days
    ),
    heat AS (
        SELECT
            EXTRACT(ISODOW FROM (p.bucket_start AT TIME ZONE 'Europe/Paris'))::integer AS weekday,
            EXTRACT(HOUR FROM (p.bucket_start AT TIME ZONE 'Europe/Paris'))::integer AS hour_of_day,
            count(DISTINCT v.user_id)::integer AS users
        FROM activity_presence p
        JOIN activity_visits v ON v.id = p.visit_id
        JOIN active_users au ON au.id = v.user_id AND au.level = 'precise'
        WHERE p.bucket_start >= _from
          AND p.bucket_start <= _to
        GROUP BY 1, 2
        HAVING count(DISTINCT v.user_id) >= 3
    ),
    heatmap AS (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'weekday', weekday,
            'hour', hour_of_day,
            'users', users
        ) ORDER BY weekday, hour_of_day), '[]'::jsonb) AS data
        FROM heat
    ),
    overview_period AS (
        SELECT
            (_to AT TIME ZONE 'Europe/Paris')::date AS to_day,
            GREATEST(1, ROUND(EXTRACT(EPOCH FROM (_to - _from)) / 86400))::integer AS days
    ),
    overview_bounds AS (
        SELECT
            (op.to_day - op.days + 1) AS from_day,
            op.to_day,
            ((op.to_day - op.days + 1)::timestamp AT TIME ZONE 'Europe/Paris') AS from_ts
        FROM overview_period op
    ),
    chart_days AS (
        SELECT (ob.from_day + g.i) AS day
        FROM overview_bounds ob
        CROSS JOIN overview_period op
        CROSS JOIN LATERAL generate_series(0, op.days - 1) AS g(i)
    ),
    invitation_sends AS (
        SELECT
            ies.invitation_id,
            (ies.sent_at AT TIME ZONE 'Europe/Paris')::date AS day
        FROM invitation_email_sends ies
        CROSS JOIN overview_bounds ob
        WHERE ies.sent_at >= ob.from_ts
          AND ies.sent_at <= _to
    ),
    invitation_stats AS (
        SELECT
            count(*)::integer AS sent,
            count(DISTINCT ies.invitation_id) FILTER (WHERE i.accepted_at IS NOT NULL)::integer
                AS accepted
        FROM invitation_sends ies
        LEFT JOIN invitations i ON i.id = ies.invitation_id
    ),
    invitation_daily_counts AS (
        SELECT day, count(*)::integer AS count
        FROM invitation_sends
        GROUP BY day
    ),
    invitation_daily AS (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'day', to_char(d.day, 'YYYY-MM-DD'),
            'count', COALESCE(c.count, 0)
        ) ORDER BY d.day), '[]'::jsonb) AS data
        FROM chart_days d
        LEFT JOIN invitation_daily_counts c ON c.day = d.day
    ),
    account_rows AS (
        SELECT
            (u.created_at AT TIME ZONE 'Europe/Paris')::date AS day,
            EXISTS (
                SELECT 1
                FROM invitations i
                WHERE i.accepted_user_id = u.id
                  AND i.accepted_at IS NOT NULL
            ) AS invited
        FROM users u
        CROSS JOIN overview_bounds ob
        WHERE u.created_at >= ob.from_ts
          AND u.created_at <= _to
    ),
    account_stats AS (
        SELECT
            count(*)::integer AS created,
            count(*) FILTER (WHERE invited)::integer AS invited
        FROM account_rows
    ),
    account_daily_counts AS (
        SELECT
            day,
            count(*) FILTER (WHERE invited)::integer AS invited,
            count(*) FILTER (WHERE NOT invited)::integer AS other
        FROM account_rows
        GROUP BY day
    ),
    account_daily AS (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'day', to_char(d.day, 'YYYY-MM-DD'),
            'invited', COALESCE(c.invited, 0),
            'other', COALESCE(c.other, 0)
        ) ORDER BY d.day), '[]'::jsonb) AS data
        FROM chart_days d
        LEFT JOIN account_daily_counts c ON c.day = d.day
    )
    SELECT jsonb_build_object(
        'forbidden', false,
        'from', to_char(_from AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'to', to_char(_to AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'today', to_char(today_paris, 'YYYY-MM-DD'),
        'coverage', (
            SELECT jsonb_build_object(
                'precise', precise,
                'daily', daily,
                'none', none,
                'total', total
            )
            FROM coverage
        ),
        'active', (
            SELECT jsonb_build_object(
                'today', today,
                'week', week,
                'month', month
            )
            FROM active_counts
        ),
        'dailyActive', (SELECT data FROM daily_active),
        'visits', (
            SELECT jsonb_build_object(
                'count', count,
                'medianSeconds', median_seconds,
                'totalSeconds', total_seconds
            )
            FROM visit_stats
        ),
        'distribution', (SELECT data FROM distribution),
        'frequency', (
            SELECT jsonb_build_object(
                'activeUsers', active_users,
                'averageVisits', average_visits,
                'oneVisitUsers', one_visit_users,
                'threePlusUsers', three_plus_users
            )
            FROM frequency
        ),
        'hourHeatmap', (SELECT data FROM heatmap),
        'invitations', (
            SELECT jsonb_build_object(
                'sent', s.sent,
                'accepted', s.accepted,
                'daily', (SELECT data FROM invitation_daily)
            )
            FROM invitation_stats s
        ),
        'accounts', (
            SELECT jsonb_build_object(
                'created', s.created,
                'invited', s.invited,
                'daily', (SELECT data FROM account_daily)
            )
            FROM account_stats s
        )
    ) INTO result;

    RETURN result;
END;
$$;

COMMENT ON FUNCTION get_admin_activity_page_data(text, timestamp with time zone, timestamp with time zone)
    IS 'Returns the admin activity overview document: consent coverage, active counts, daily active counts, visit duration metrics, duration distribution, frequency, hour heatmap (cells under 3 accounts omitted), invitation sends and account creations for the period.';


-- Called by authHandle and requireOpdsUser after a successful authentication
-- when the activity throttle allows it. The advisory lock serializes concurrent
-- requests for the same user; the connection gap decides whether connection
-- counters are incremented. When _browser_session is true, the effective
-- access_visibility consent decides what presence is written: precise writes
-- visits, 15-minute buckets and days; daily writes days only; none writes nothing.
SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS record_user_activity(text, interval);

SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION record_user_activity(
    _user_id text,
    _connection_gap interval,
    _visit_gap interval,
    _browser_session boolean
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    previous timestamp with time zone;
    latest_document jsonb;
    is_connection boolean;
    consent_level text;
    is_new_visit boolean;
    starts_visit boolean := false;
    current_visit_id bigint;
    day_paris date;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('consent_activity:' || _user_id)::bigint);

    SELECT last_seen_at INTO previous
    FROM user_activity
    WHERE user_id = _user_id
    FOR UPDATE;

    is_connection := previous IS NULL OR previous <= now() - _connection_gap;

    IF is_connection THEN
        SELECT document INTO latest_document
        FROM consent_config_versions
        ORDER BY id DESC
        LIMIT 1;

        IF latest_document IS NOT NULL THEN
            INSERT INTO consent_activity (
                user_id,
                consent_id,
                consent_version,
                connection_count,
                last_connection_at
            )
            SELECT
                _user_id,
                c->>'id',
                (c->>'version')::integer,
                1,
                now()
            FROM jsonb_array_elements(latest_document->'consents') AS c
            WHERE (c->>'required')::boolean
              AND c->'grace'->>'kind' = 'connections'
              AND NOT EXISTS (
                  SELECT 1
                  FROM consent_answers a
                  WHERE a.user_id = _user_id
                    AND a.statement_id = c->>'id'
                    AND a.statement_version = (c->>'version')::integer
              )
            ON CONFLICT (user_id, consent_id, consent_version)
            DO UPDATE SET
                connection_count = consent_activity.connection_count + 1,
                last_connection_at = now();
        END IF;
    END IF;

    IF _browser_session THEN
        SELECT COALESCE(
            get_user_effective_consent(_user_id, 'access_visibility', 'en')->>'value',
            'none'
        ) INTO consent_level;

        is_new_visit := previous IS NULL OR previous <= now() - _visit_gap;
        day_paris := (now() AT TIME ZONE 'Europe/Paris')::date;

        IF consent_level = 'precise' THEN
            IF NOT is_new_visit THEN
                SELECT id INTO current_visit_id
                FROM activity_visits
                WHERE user_id = _user_id
                  AND last_seen_at > now() - _visit_gap
                ORDER BY last_seen_at DESC
                LIMIT 1;
            END IF;

            IF current_visit_id IS NULL THEN
                INSERT INTO activity_visits (user_id, started_at, last_seen_at)
                VALUES (_user_id, now(), now())
                RETURNING id INTO current_visit_id;
                starts_visit := true;
            ELSE
                UPDATE activity_visits
                SET last_seen_at = now()
                WHERE id = current_visit_id;
            END IF;

            INSERT INTO activity_presence (visit_id, bucket_start)
            VALUES (
                current_visit_id,
                to_timestamp(floor(extract(epoch FROM now()) / 900) * 900)
            )
            ON CONFLICT DO NOTHING;
        ELSIF consent_level = 'daily' THEN
            starts_visit := is_new_visit;
        END IF;

        IF consent_level IN ('precise', 'daily') THEN
            IF starts_visit THEN
                INSERT INTO activity_days (user_id, day, visit_count)
                VALUES (_user_id, day_paris, 1)
                ON CONFLICT (user_id, day)
                DO UPDATE SET visit_count = activity_days.visit_count + 1;
            ELSE
                INSERT INTO activity_days (user_id, day, visit_count)
                VALUES (_user_id, day_paris, 1)
                ON CONFLICT (user_id, day) DO NOTHING;
            END IF;
        END IF;
    END IF;

    INSERT INTO user_activity (user_id, last_seen_at, last_browser_at)
    VALUES (
        _user_id,
        now(),
        CASE WHEN _browser_session THEN now() END
    )
    ON CONFLICT (user_id) DO UPDATE SET
        last_seen_at = now(),
        last_browser_at = CASE
            WHEN _browser_session THEN now()
            ELSE user_activity.last_browser_at
        END;

    RETURN jsonb_build_object(
        'connection', is_connection,
        'lastSeenAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    );
END;
$$;

COMMENT ON FUNCTION record_user_activity(text, interval, interval, boolean)
    IS 'Records the last authenticated activity, increments connection-grace counters after the inactivity gap, writes consent-gated presence when _browser_session is true (precise: visits, buckets, days; daily: days; none: nothing), and returns {connection, lastSeenAt}.';

-- Metadata-only upgrade for video transcripts: sets content_chunks.start_seconds
-- from an explicit list of {chunk_index, start_seconds}. The UPDATE touches no
-- other column, so the existing content and embedding vectors stay valid.
CREATE OR REPLACE FUNCTION set_content_chunk_start_seconds(
    _source_file TEXT,
    _start_seconds JSONB
)
RETURNS INTEGER
LANGUAGE sql
AS $$
    WITH updated AS (
        UPDATE content_chunks AS chunk
           SET start_seconds = value.start_seconds,
               updated_at = NOW()
          FROM jsonb_to_recordset(_start_seconds)
               AS value(chunk_index INTEGER, start_seconds INTEGER)
         WHERE chunk.markdown_source_file = _source_file
           AND chunk.chunk_index = value.chunk_index
           AND chunk.start_seconds IS DISTINCT FROM value.start_seconds
        RETURNING 1
    )
    SELECT count(*)::INTEGER FROM updated;
$$;

COMMENT ON FUNCTION set_content_chunk_start_seconds(TEXT, JSONB)
    IS 'Set content_chunks.start_seconds for one Markdown document from a JSON array of {chunk_index, start_seconds}, without touching content or embeddings.';

-- ─────────────────────────────────────────────────────────────────────────────
-- Job queue
-- Called by src/lib/server/jobs/worker.js. Server code inserts into `jobs`
-- directly; the AFTER INSERT trigger wakes the workers.
-- ─────────────────────────────────────────────────────────────────────────────

SET LOCAL client_min_messages = warning;
DROP FUNCTION IF EXISTS claim_job(text);
SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION claim_job(
    _worker_id text,
    _queue text DEFAULT 'default'
) RETURNS SETOF jobs
LANGUAGE sql
AS $$
    WITH next_job AS (
        SELECT id
        FROM jobs
        WHERE state = 'pending'
          AND queue = _queue
          AND run_at <= now()
          AND attempts < max_attempts
        ORDER BY run_at, id
        FOR UPDATE SKIP LOCKED
        LIMIT 1
    )
    UPDATE jobs
    SET state = 'running',
        attempts = attempts + 1,
        started_at = now(),
        locked_at = now(),
        locked_by = _worker_id
    FROM next_job
    WHERE jobs.id = next_job.id
    RETURNING jobs.*;
$$;

COMMENT ON FUNCTION claim_job(text, text)
    IS 'Claims the oldest due pending job in one queue for one worker, or returns no row.';

-- Moves a batch forward after one of its child jobs became terminal. Pending
-- siblings are stopped after the first terminal failure when the batch asks
-- for it. When no child job is active anymore, inserts the single finalizer
-- job and moves the batch to finalizing.
CREATE OR REPLACE FUNCTION advance_job_batch(_batch_id BIGINT)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_batch job_batches%ROWTYPE;
    v_pending INTEGER;
    v_running INTEGER;
    v_succeeded INTEGER;
    v_failed INTEGER;
    v_error TEXT;
    v_finalize_job_id BIGINT;
BEGIN
    SELECT * INTO v_batch
      FROM job_batches
     WHERE id = _batch_id
     FOR UPDATE;

    IF NOT FOUND OR v_batch.state <> 'running' THEN
        RETURN;
    END IF;

    IF v_batch.cancel_pending_on_failure
       AND EXISTS (
           SELECT 1
             FROM jobs
            WHERE batch_id = _batch_id
              AND state = 'failed'
              AND last_error IS DISTINCT FROM 'cancelled because a batch sibling failed'
       ) THEN
        UPDATE jobs
           SET state = 'failed',
               last_error = 'cancelled because a batch sibling failed',
               transient_payload = '{}'::jsonb,
               locked_at = NULL,
               locked_by = NULL,
               finished_at = now()
         WHERE batch_id = _batch_id
           AND state = 'pending';
    END IF;

    SELECT
        count(*) FILTER (WHERE state = 'pending')::int,
        count(*) FILTER (WHERE state = 'running')::int
      INTO v_pending, v_running
      FROM jobs
     WHERE batch_id = _batch_id;

    IF v_pending > 0 OR v_running > 0 THEN
        RETURN;
    END IF;

    SELECT
        count(*) FILTER (WHERE state = 'succeeded')::int,
        count(*) FILTER (WHERE state = 'failed')::int,
        (
            SELECT last_error
              FROM jobs failed_job
             WHERE failed_job.batch_id = _batch_id
               AND failed_job.state = 'failed'
               AND failed_job.last_error IS DISTINCT FROM 'cancelled because a batch sibling failed'
             ORDER BY failed_job.id
             LIMIT 1
        )
      INTO v_succeeded, v_failed, v_error
      FROM jobs
     WHERE batch_id = _batch_id;

    INSERT INTO jobs (kind, queue, payload)
    VALUES (
        v_batch.finalize_kind,
        v_batch.finalize_queue,
        COALESCE(v_batch.finalize_payload, '{}'::jsonb) || jsonb_build_object('batchId', _batch_id::text)
    )
    RETURNING id INTO v_finalize_job_id;

    UPDATE job_batches
       SET state = 'finalizing',
           result = jsonb_build_object(
               'jobs', v_succeeded + v_failed,
               'succeeded', v_succeeded,
               'failed', v_failed
           ),
           error = CASE
               WHEN v_failed > 0 THEN left(COALESCE(v_error, 'batch job failed'), 2000)
               ELSE NULL
           END,
           finalize_job_id = v_finalize_job_id,
           updated_at = now()
     WHERE id = _batch_id;
END;
$$;

COMMENT ON FUNCTION advance_job_batch(BIGINT)
    IS 'Locks one running batch, stops pending siblings on the first terminal failure when cancel_pending_on_failure is true, and inserts the single finalizer job once no child job is pending or running.';

-- Updates a batch after its finalizer job became terminal, or moves the batch
-- of a terminal child job forward.
CREATE OR REPLACE FUNCTION settle_job_batch_after_terminal(_job_id BIGINT)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_job jobs%ROWTYPE;
    v_batch job_batches%ROWTYPE;
    v_state TEXT;
BEGIN
    SELECT * INTO v_job FROM jobs WHERE id = _job_id;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF v_job.batch_id IS NOT NULL THEN
        PERFORM advance_job_batch(v_job.batch_id);
        RETURN;
    END IF;

    SELECT * INTO v_batch
      FROM job_batches
     WHERE finalize_job_id = _job_id
       AND state = 'finalizing'
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF v_job.state = 'succeeded' THEN
        v_state := CASE
            WHEN COALESCE((v_batch.result->>'failed')::int, 0) > 0 THEN 'failed'
            ELSE 'succeeded'
        END;

        UPDATE job_batches
           SET state = v_state,
               finished_at = now(),
               updated_at = now()
         WHERE id = v_batch.id;
    ELSIF v_job.state = 'failed' THEN
        UPDATE job_batches
           SET state = 'failed',
               error = left(COALESCE(v_job.last_error, 'batch finalizer failed'), 2000),
               finished_at = now(),
               updated_at = now()
         WHERE id = v_batch.id;
    END IF;
END;
$$;

COMMENT ON FUNCTION settle_job_batch_after_terminal(BIGINT)
    IS 'Settles a batch after a terminal job: advances the child batch, or marks the batch succeeded or failed when its finalizer job succeeded or failed for good.';

CREATE OR REPLACE FUNCTION complete_job(
    _id bigint,
    _worker_id text,
    _attempts integer,
    _result jsonb DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
    v_job_id bigint;
BEGIN
    UPDATE jobs
    SET state = 'succeeded',
        transient_payload = '{}'::jsonb,
        result = _result,
        finished_at = now(),
        locked_at = NULL,
        locked_by = NULL
    WHERE id = _id
      AND state = 'running'
      AND locked_by = _worker_id
      AND attempts = _attempts
    RETURNING id INTO v_job_id;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    PERFORM settle_job_batch_after_terminal(v_job_id);

    RETURN true;
END;
$$;

COMMENT ON FUNCTION complete_job(bigint, text, integer, jsonb)
    IS 'Marks a running job succeeded, clears its transient payload, and returns false when the worker no longer owns that attempt.';

CREATE OR REPLACE FUNCTION fail_job(
    _id bigint,
    _worker_id text,
    _attempts integer,
    _error text,
    _retry_at timestamp with time zone
) RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
    v_job_id bigint;
    v_state text;
BEGIN
    UPDATE jobs
    SET state = CASE
            WHEN attempts >= max_attempts THEN 'failed'
            ELSE 'pending'
        END,
        run_at = CASE
            WHEN attempts >= max_attempts THEN run_at
            ELSE COALESCE(_retry_at, now())
        END,
        last_error = left(_error, 2000),
        started_at = CASE
            WHEN attempts >= max_attempts THEN started_at
            ELSE NULL
        END,
        locked_at = NULL,
        locked_by = NULL,
        finished_at = CASE
            WHEN attempts >= max_attempts THEN now()
            ELSE NULL
        END,
        transient_payload = CASE
            WHEN attempts >= max_attempts THEN '{}'::jsonb
            ELSE transient_payload
        END
    WHERE id = _id
      AND state = 'running'
      AND locked_by = _worker_id
      AND attempts = _attempts
    RETURNING id, state INTO v_job_id, v_state;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    IF v_state = 'failed' THEN
        PERFORM settle_job_batch_after_terminal(v_job_id);
    END IF;

    RETURN v_state;
END;
$$;

COMMENT ON FUNCTION fail_job(bigint, text, integer, text, timestamp with time zone)
    IS 'Marks a running job failed; returns pending for a retry or failed when attempts are exhausted. Clears the transient payload on terminal failure.';

-- Marks a running job failed immediately, without scheduling a retry. The
-- worker uses it for deterministic errors that a new attempt cannot fix, such
-- as a truncated LLM response.
CREATE OR REPLACE FUNCTION fail_job_permanently(
    _id bigint,
    _worker_id text,
    _attempts integer,
    _error text
) RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
    v_job_id bigint;
BEGIN
    UPDATE jobs
    SET state = 'failed',
        last_error = left(_error, 2000),
        locked_at = NULL,
        locked_by = NULL,
        finished_at = now(),
        transient_payload = '{}'::jsonb
    WHERE id = _id
      AND state = 'running'
      AND locked_by = _worker_id
      AND attempts = _attempts
    RETURNING id INTO v_job_id;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    PERFORM settle_job_batch_after_terminal(v_job_id);

    RETURN 'failed';
END;
$$;

COMMENT ON FUNCTION fail_job_permanently(bigint, text, integer, text)
    IS 'Marks a running job failed without a retry, clears its transient payload and settles its job batch; returns failed, or no row when the worker no longer owns that attempt.';

CREATE OR REPLACE FUNCTION heartbeat_job(
    _id bigint,
    _worker_id text
) RETURNS boolean
LANGUAGE sql
AS $$
    WITH touched AS (
        UPDATE jobs
        SET locked_at = now()
        WHERE id = _id
          AND state = 'running'
          AND locked_by = _worker_id
        RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM touched);
$$;

COMMENT ON FUNCTION heartbeat_job(bigint, text)
    IS 'Refreshes the lock of a running job; returns false when the worker no longer owns it.';

CREATE OR REPLACE FUNCTION requeue_expired_jobs(
    _locked_before timestamp with time zone
) RETURNS TABLE (id bigint, state text)
LANGUAGE plpgsql
AS $$
#variable_conflict use_column
DECLARE
    v_row RECORD;
BEGIN
    FOR v_row IN
        WITH requeued AS (
            UPDATE jobs
            SET state = CASE
                    WHEN attempts >= max_attempts THEN 'failed'
                    ELSE 'pending'
                END,
                run_at = CASE
                    WHEN attempts >= max_attempts THEN run_at
                    ELSE now()
                END,
                last_error = COALESCE(last_error, 'worker lock expired'),
                started_at = CASE
                    WHEN attempts >= max_attempts THEN started_at
                    ELSE NULL
                END,
                locked_at = NULL,
                locked_by = NULL,
                finished_at = CASE
                    WHEN attempts >= max_attempts THEN now()
                    ELSE NULL
                END,
                transient_payload = CASE
                    WHEN attempts >= max_attempts THEN '{}'::jsonb
                    ELSE transient_payload
                END
            WHERE jobs.state = 'running'
              AND jobs.locked_at < _locked_before
            RETURNING jobs.id, jobs.state
        )
        SELECT requeued.id, requeued.state FROM requeued
    LOOP
        IF v_row.state = 'failed' THEN
            PERFORM settle_job_batch_after_terminal(v_row.id);
        END IF;

        id := v_row.id;
        state := v_row.state;
        RETURN NEXT;
    END LOOP;
END;
$$;

COMMENT ON FUNCTION requeue_expired_jobs(timestamp with time zone)
    IS 'Releases jobs whose heartbeat stopped; safe to run from several workers at once. Clears the transient payload when attempts are exhausted.';

CREATE OR REPLACE FUNCTION stop_job(_id bigint)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
    v_job_id bigint;
BEGIN
    UPDATE jobs
    SET state = 'failed',
        transient_payload = '{}'::jsonb,
        last_error = 'stopped by an operator',
        locked_at = NULL,
        locked_by = NULL,
        finished_at = now()
    WHERE id = _id
      AND state IN ('pending', 'running')
    RETURNING id INTO v_job_id;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    PERFORM settle_job_batch_after_terminal(v_job_id);

    RETURN 'failed';
END;
$$;

COMMENT ON FUNCTION stop_job(bigint)
    IS 'Stops a pending or running job, clears its transient payload, and marks it failed; returns the new state, or no row when the job was already finished.';

-- Creates one batch and its child jobs in one transaction. A non-null
-- batch_key makes the call idempotent. With no child jobs, the finalizer is
-- enqueued immediately through advance_job_batch.
--
-- `_jobs` is a JSONB array with one payload object per child job. Each object
-- becomes the `payload` of one jobs row with `kind = _kind`, `queue = _queue`
-- and `batch_id` set to the new batch. The keys are free-form; the function
-- only checks that each element is a JSON object. Example:
--
--   '[
--      {"importId": "42", "stage": "embeddings", "position": 0, "path": "chapter-01.md"},
--      {"importId": "42", "stage": "embeddings", "position": 1, "path": "chapter-02.md"}
--    ]'::jsonb
--
-- An empty array `'[]'::jsonb` creates the batch without child jobs and
-- enqueues the finalizer immediately.
CREATE OR REPLACE FUNCTION enqueue_job_batch(
    _batch_key TEXT,
    _kind TEXT,
    _queue TEXT,
    _jobs JSONB,
    _finalize_kind TEXT,
    _finalize_queue TEXT,
    _finalize_payload JSONB DEFAULT '{}'::jsonb,
    _cancel_pending_on_failure BOOLEAN DEFAULT true
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_batch job_batches%ROWTYPE;
    v_item RECORD;
    v_job_id BIGINT;
BEGIN
    IF _batch_key IS NOT NULL AND btrim(_batch_key) = '' THEN
        RAISE EXCEPTION 'Batch key must not be empty when provided';
    END IF;

    IF _jobs IS NULL OR jsonb_typeof(_jobs) <> 'array' THEN
        RAISE EXCEPTION 'Batch jobs must be a JSON array';
    END IF;

    IF _finalize_payload IS NOT NULL AND jsonb_typeof(_finalize_payload) <> 'object' THEN
        RAISE EXCEPTION 'Batch finalize payload must be a JSON object';
    END IF;

    IF _batch_key IS NOT NULL THEN
        SELECT * INTO v_batch FROM job_batches WHERE batch_key = _batch_key;

        IF FOUND THEN
            RETURN jsonb_build_object(
                'id', v_batch.id::text,
                'batch_key', v_batch.batch_key,
                'kind', v_batch.kind,
                'state', v_batch.state,
                'created', false,
                'finalize_job_id', v_batch.finalize_job_id::text,
                'job_ids', COALESCE((
                    SELECT jsonb_agg(job.id::text ORDER BY job.id)
                      FROM jobs job
                     WHERE job.batch_id = v_batch.id
                ), '[]'::jsonb)
            );
        END IF;
    END IF;

    INSERT INTO job_batches (
        batch_key,
        kind,
        finalize_kind,
        finalize_queue,
        finalize_payload,
        cancel_pending_on_failure
    )
    VALUES (
        _batch_key,
        btrim(_kind),
        btrim(_finalize_kind),
        _finalize_queue,
        COALESCE(_finalize_payload, '{}'::jsonb),
        _cancel_pending_on_failure
    )
    ON CONFLICT (batch_key) DO NOTHING
    RETURNING * INTO v_batch;

    IF NOT FOUND THEN
        SELECT * INTO v_batch FROM job_batches WHERE batch_key = _batch_key;

        RETURN jsonb_build_object(
            'id', v_batch.id::text,
            'batch_key', v_batch.batch_key,
            'kind', v_batch.kind,
            'state', v_batch.state,
            'created', false,
            'finalize_job_id', v_batch.finalize_job_id::text,
            'job_ids', COALESCE((
                SELECT jsonb_agg(job.id::text ORDER BY job.id)
                  FROM jobs job
                 WHERE job.batch_id = v_batch.id
            ), '[]'::jsonb)
        );
    END IF;

    FOR v_item IN SELECT value AS payload FROM jsonb_array_elements(_jobs) LOOP
        IF jsonb_typeof(v_item.payload) <> 'object' THEN
            RAISE EXCEPTION 'Each batch job payload must be a JSON object';
        END IF;

        INSERT INTO jobs (kind, queue, payload, batch_id)
        VALUES (_kind, _queue, v_item.payload, v_batch.id)
        RETURNING id INTO v_job_id;
    END LOOP;

    IF jsonb_array_length(_jobs) = 0 THEN
        PERFORM advance_job_batch(v_batch.id);
        SELECT * INTO v_batch FROM job_batches WHERE id = v_batch.id;
    END IF;

    RETURN jsonb_build_object(
        'id', v_batch.id::text,
        'batch_key', v_batch.batch_key,
        'kind', v_batch.kind,
        'state', v_batch.state,
        'created', true,
        'finalize_job_id', v_batch.finalize_job_id::text,
        'job_ids', COALESCE((
            SELECT jsonb_agg(job.id::text ORDER BY job.id)
              FROM jobs job
             WHERE job.batch_id = v_batch.id
        ), '[]'::jsonb)
    );
END;
$$;

COMMENT ON FUNCTION enqueue_job_batch(TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, JSONB, BOOLEAN)
    IS 'Creates one job batch and its child jobs in one transaction, or returns the existing batch for the same non-null batch_key. Each job payload is an object. An empty job array enqueues the finalizer immediately.';

-- Cancels a running batch, stops its pending child jobs and keeps running
-- children untouched. Returns {ok:false, reason} for unknown or non-running
-- batches.
CREATE OR REPLACE FUNCTION cancel_job_batch(_batch_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_batch job_batches%ROWTYPE;
    v_stopped INTEGER := 0;
BEGIN
    SELECT * INTO v_batch
      FROM job_batches
     WHERE id = _batch_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'batch_not_found');
    END IF;

    IF v_batch.state <> 'running' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'batch_not_running', 'state', v_batch.state);
    END IF;

    UPDATE jobs
       SET state = 'failed',
           transient_payload = '{}'::jsonb,
           last_error = 'batch cancelled',
           locked_at = NULL,
           locked_by = NULL,
           finished_at = now()
     WHERE batch_id = _batch_id
       AND state = 'pending';

    GET DIAGNOSTICS v_stopped = ROW_COUNT;

    UPDATE job_batches
       SET state = 'cancelled',
           error = 'batch cancelled',
           finished_at = now(),
           updated_at = now()
     WHERE id = _batch_id;

    RETURN jsonb_build_object(
        'ok', true,
        'batch_id', _batch_id::text,
        'state', 'cancelled',
        'stopped_jobs', v_stopped
    );
END;
$$;

COMMENT ON FUNCTION cancel_job_batch(BIGINT)
    IS 'Cancels one running job batch, marks its pending child jobs failed with a batch cancelled error and leaves running children to stop at their next checkpoint.';

CREATE OR REPLACE FUNCTION get_job_batch(_batch_id BIGINT)
RETURNS JSONB
LANGUAGE sql STABLE
AS $$
    SELECT jsonb_build_object(
        'id', batch.id::text,
        'batch_key', batch.batch_key,
        'kind', batch.kind,
        'state', batch.state,
        'cancel_pending_on_failure', batch.cancel_pending_on_failure,
        'finalize_kind', batch.finalize_kind,
        'finalize_queue', batch.finalize_queue,
        'finalize_payload', batch.finalize_payload,
        'finalize_job_id', batch.finalize_job_id::text,
        'result', batch.result,
        'error', batch.error,
        'created_at', to_char(batch.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'updated_at', to_char(batch.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'finished_at', CASE
            WHEN batch.finished_at IS NULL THEN NULL
            ELSE to_char(batch.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        END,
        'jobs', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'id', job.id::text,
                    'state', job.state,
                    'payload', job.payload,
                    'result', job.result,
                    'last_error', job.last_error,
                    'started_at', CASE
                        WHEN job.started_at IS NULL THEN NULL
                        ELSE to_char(job.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                    END,
                    'finished_at', CASE
                        WHEN job.finished_at IS NULL THEN NULL
                        ELSE to_char(job.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                    END
                )
                ORDER BY job.id
            )
            FROM jobs job
            WHERE job.batch_id = batch.id
        ), '[]'::jsonb)
    )
    FROM job_batches batch
    WHERE batch.id = _batch_id;
$$;

COMMENT ON FUNCTION get_job_batch(BIGINT)
    IS 'Returns one job batch with its counters, finalizer reference and child jobs as JSONB, or NULL when the batch does not exist.';

CREATE OR REPLACE FUNCTION enqueue_due_scheduled_task(
    _name text,
    _expected_next_run_at timestamp with time zone,
    _next_run_at timestamp with time zone
) RETURNS bigint
LANGUAGE sql
AS $$
    WITH claimed AS (
        UPDATE scheduled_tasks
        SET next_run_at = _next_run_at,
            last_occurrence_at = _expected_next_run_at
        WHERE name = _name
          AND next_run_at = _expected_next_run_at
        RETURNING kind, queue, payload, _expected_next_run_at AS run_at
    )
    INSERT INTO jobs (kind, queue, payload, run_at)
    SELECT kind, queue, payload, run_at FROM claimed
    RETURNING id;
$$;

COMMENT ON FUNCTION enqueue_due_scheduled_task(text, timestamp with time zone, timestamp with time zone)
    IS 'Atomically advances one schedule and enqueues its occurrence; the compare-and-swap prevents duplicates.';

SET LOCAL client_min_messages = warning;
DROP FUNCTION IF EXISTS register_scheduled_task(text, text, text, text, jsonb, timestamp with time zone);
SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION register_scheduled_task(
    _name text,
    _kind text,
    _cron text,
    _timezone text,
    _payload jsonb,
    _next_run_at timestamp with time zone,
    _queue text DEFAULT 'default'
) RETURNS void
LANGUAGE sql
AS $$
    INSERT INTO scheduled_tasks (
        name,
        kind,
        queue,
        cron,
        timezone,
        payload,
        next_run_at
    )
    VALUES (
        _name,
        _kind,
        _queue,
        _cron,
        _timezone,
        _payload,
        _next_run_at
    )
    ON CONFLICT (name) DO UPDATE
    SET kind = EXCLUDED.kind,
        queue = EXCLUDED.queue,
        cron = EXCLUDED.cron,
        timezone = EXCLUDED.timezone,
        payload = EXCLUDED.payload,
        next_run_at = CASE
            WHEN scheduled_tasks.cron IS DISTINCT FROM EXCLUDED.cron
              OR scheduled_tasks.timezone IS DISTINCT FROM EXCLUDED.timezone
            THEN EXCLUDED.next_run_at
            ELSE scheduled_tasks.next_run_at
        END
    WHERE scheduled_tasks.kind IS DISTINCT FROM EXCLUDED.kind
       OR scheduled_tasks.queue IS DISTINCT FROM EXCLUDED.queue
       OR scheduled_tasks.cron IS DISTINCT FROM EXCLUDED.cron
       OR scheduled_tasks.timezone IS DISTINCT FROM EXCLUDED.timezone
       OR scheduled_tasks.payload IS DISTINCT FROM EXCLUDED.payload;
$$;

COMMENT ON FUNCTION register_scheduled_task(text, text, text, text, jsonb, timestamp with time zone, text)
    IS 'Upserts a schedule from the worker definition, including its queue; preserves next_run_at when the expression did not change.';

CREATE OR REPLACE FUNCTION delete_scheduled_tasks_except(_names text[])
RETURNS integer
LANGUAGE sql
AS $$
    WITH deleted AS (
        DELETE FROM scheduled_tasks
        WHERE NOT (name = ANY(_names))
        RETURNING 1
    )
    SELECT count(*)::int FROM deleted;
$$;

COMMENT ON FUNCTION delete_scheduled_tasks_except(text[])
    IS 'Removes schedules that are no longer defined in the worker; returns the number deleted.';

-- Enqueues one initial pricing.refresh job when no fetched token price or no
-- fetched audio price exists. The second case covers an instance that fetched
-- its prices before the audio prices were supported.
-- The seeded manual Voyage rows do not count as fetched data. The advisory
-- transaction lock serializes concurrent worker starts, and a pending or
-- running refresh job prevents a duplicate job.
CREATE OR REPLACE FUNCTION enqueue_initial_pricing_refresh()
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_job_id BIGINT;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('sklein-bibliography-corpus-indexer:pricing.refresh')::bigint);

    IF EXISTS (
        SELECT 1 FROM model_prices
        WHERE source <> 'manual'
          AND COALESCE(
              price_per_million_input_usd,
              price_per_million_output_usd,
              price_per_million_cached_input_usd
          ) IS NOT NULL
    ) AND EXISTS (
        SELECT 1 FROM model_prices
        WHERE source <> 'manual'
          AND price_per_audio_minute_usd IS NOT NULL
    ) THEN
        RETURN NULL;
    END IF;

    IF EXISTS (
        SELECT 1 FROM jobs
        WHERE kind = 'pricing.refresh'
          AND state IN ('pending', 'running')
    ) THEN
        RETURN NULL;
    END IF;

    INSERT INTO jobs (kind, queue, payload)
    VALUES ('pricing.refresh', 'pricing', '{}'::jsonb)
    RETURNING id INTO v_job_id;

    RETURN v_job_id;
END;
$$;

COMMENT ON FUNCTION enqueue_initial_pricing_refresh()
    IS 'Enqueues one pending pricing.refresh job when model_prices has no fetched token price or no fetched audio price. Returns NULL when both exist, or when a job is already pending or running.';

CREATE OR REPLACE FUNCTION trigger_jobs_after_insert_notify()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_notify('jobs_ready', '');
    RETURN NEW;
END;
$$;
-- Counts the anonymous daily active totals for one Europe/Paris day from
-- user_activity.last_seen_at and upserts the row in site_daily_stats.
-- Idempotent: running twice for the same day replaces the row.
CREATE OR REPLACE FUNCTION upsert_site_daily_stats(_day date)
RETURNS jsonb
LANGUAGE sql
AS $$
    WITH bounds AS (
        SELECT
            _day AS day,
            ((_day - 29)::timestamp AT TIME ZONE 'Europe/Paris') AS start_30d,
            ((_day - 6)::timestamp AT TIME ZONE 'Europe/Paris') AS start_7d,
            (_day::timestamp AT TIME ZONE 'Europe/Paris') AS start_day,
            ((_day + 1)::timestamp AT TIME ZONE 'Europe/Paris') AS end_day
    ),
    totals AS (
        SELECT
            count(*) FILTER (
                WHERE ua.last_seen_at >= b.start_day
                  AND ua.last_seen_at < b.end_day
            )::integer AS active_users,
            count(*) FILTER (
                WHERE ua.last_seen_at >= b.start_7d
                  AND ua.last_seen_at < b.end_day
            )::integer AS active_users_7d,
            count(*) FILTER (
                WHERE ua.last_seen_at >= b.start_30d
                  AND ua.last_seen_at < b.end_day
            )::integer AS active_users_30d
        FROM user_activity ua
        JOIN users u ON u.id = ua.user_id AND u.is_active
        CROSS JOIN bounds b
    )
    INSERT INTO site_daily_stats (
        day,
        active_users,
        active_users_7d,
        active_users_30d
    )
    SELECT b.day, t.active_users, t.active_users_7d, t.active_users_30d
    FROM totals t
    CROSS JOIN bounds b
    ON CONFLICT (day) DO UPDATE SET
        active_users = EXCLUDED.active_users,
        active_users_7d = EXCLUDED.active_users_7d,
        active_users_30d = EXCLUDED.active_users_30d
    RETURNING jsonb_build_object(
        'day', to_char(day, 'YYYY-MM-DD'),
        'activeUsers', active_users,
        'activeUsers7d', active_users_7d,
        'activeUsers30d', active_users_30d
    );
$$;

COMMENT ON FUNCTION upsert_site_daily_stats(date)
    IS 'Counts active accounts seen on _day (Europe/Paris), on the 7 days ending that day, and on the 30 days ending that day, then upserts the anonymous row in site_daily_stats. Idempotent per day.';

-- Prunes per-user usage counters when usage_visibility is withdrawn.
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

COMMENT ON FUNCTION trigger_consent_answers_after_insert_prune_usage()
    IS 'Prunes user_document_access_daily_stats and user_document_reading_daily_stats and anonymizes documents_search_events when usage_visibility is withdrawn.';

SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS record_document_access(text, text);
DROP FUNCTION IF EXISTS record_document_reading(text, integer);
DROP FUNCTION IF EXISTS get_stats_page_data();

SET LOCAL client_min_messages = notice;

-- Used by route: src/routes/(private)/documents/+page.server.js
CREATE OR REPLACE FUNCTION record_manual_search(
    _user_id text,
    _mode text,
    _filter_authors boolean,
    _filter_title boolean,
    _filter_kind boolean,
    _content_scope text,
    _result_count integer,
    _duration_ms integer
) RETURNS void
LANGUAGE sql
AS $$
    INSERT INTO documents_search_events (
        user_id,
        mode,
        filter_authors,
        filter_title,
        filter_kind,
        content_scope,
        result_count,
        duration_ms
    )
    VALUES (
        (
            SELECT u.id
              FROM users u
             WHERE u.id = _user_id
               AND get_user_effective_consent(
                   _user_id => u.id,
                   _consent_id => 'usage_visibility',
                   _locale => 'en'
               ) ->> 'value' = 'detailed'
        ),
        _mode,
        _filter_authors,
        _filter_title,
        _filter_kind,
        _content_scope,
        _result_count,
        _duration_ms
    );
$$;

COMMENT ON FUNCTION record_manual_search(text, text, boolean, boolean, boolean, text, integer, integer)
    IS 'Records one manual search counter row. user_id is kept only when usage_visibility consent is detailed; otherwise the row stays anonymous.';

-- Used by document access routes through src/lib/server/document-stats.js.
CREATE OR REPLACE FUNCTION record_document_access(_node_slug text, _channel text, _user_id text)
RETURNS void
LANGUAGE sql
AS $$
    WITH day_bounds AS (
        SELECT (now() AT TIME ZONE 'Europe/Paris')::date AS day
    ),
    anonymous AS (
        INSERT INTO document_access_daily_stats (
            node_slug,
            day,
            channel,
            access_count
        )
        SELECT
            _node_slug,
            day_bounds.day,
            _channel,
            1
        FROM day_bounds
        ON CONFLICT (node_slug, day, channel)
        DO UPDATE SET access_count = document_access_daily_stats.access_count + 1
        RETURNING 1
    ),
    attributed_user AS (
        SELECT u.id AS user_id
          FROM users u
         WHERE u.id = _user_id
           AND get_user_effective_consent(
               _user_id => u.id,
               _consent_id => 'usage_visibility',
               _locale => 'en'
           ) ->> 'value' = 'detailed'
    ),
    per_user AS (
        INSERT INTO user_document_access_daily_stats (
            user_id,
            day,
            channel,
            access_count
        )
        SELECT
            attributed_user.user_id,
            day_bounds.day,
            _channel,
            1
        FROM attributed_user, day_bounds
        ON CONFLICT (user_id, day, channel)
        DO UPDATE SET access_count = user_document_access_daily_stats.access_count + 1
        RETURNING 1
    )
    SELECT NULL;
$$;

COMMENT ON FUNCTION record_document_access(text, text, text)
    IS 'Increments the anonymous daily access counter for one document slug and channel on the current Europe/Paris day, and the per-user counter only when usage_visibility consent is detailed.';

CREATE OR REPLACE FUNCTION record_document_reading(_node_slug text, _seconds integer, _user_id text)
RETURNS boolean
LANGUAGE sql
AS $$
    WITH accepted AS (
        SELECT
            _node_slug AS node_slug,
            _seconds AS seconds,
            (now() AT TIME ZONE 'Europe/Paris')::date AS day
        WHERE _seconds BETWEEN 1 AND 7200
    ),
    anonymous AS (
        INSERT INTO document_reading_daily_stats (
            node_slug,
            day,
            read_seconds,
            reading_sessions
        )
        SELECT
            node_slug,
            day,
            seconds,
            1
        FROM accepted
        ON CONFLICT (node_slug, day)
        DO UPDATE SET
            read_seconds = document_reading_daily_stats.read_seconds + EXCLUDED.read_seconds,
            reading_sessions = document_reading_daily_stats.reading_sessions + 1
        RETURNING 1
    ),
    attributed_user AS (
        SELECT u.id AS user_id
          FROM users u
         WHERE u.id = _user_id
           AND get_user_effective_consent(
               _user_id => u.id,
               _consent_id => 'usage_visibility',
               _locale => 'en'
           ) ->> 'value' = 'detailed'
    ),
    per_user AS (
        INSERT INTO user_document_reading_daily_stats (
            user_id,
            day,
            read_seconds,
            reading_sessions
        )
        SELECT
            attributed_user.user_id,
            accepted.day,
            accepted.seconds,
            1
        FROM attributed_user, accepted
        ON CONFLICT (user_id, day)
        DO UPDATE SET
            read_seconds = user_document_reading_daily_stats.read_seconds + EXCLUDED.read_seconds,
            reading_sessions = user_document_reading_daily_stats.reading_sessions + 1
        RETURNING 1
    )
    SELECT EXISTS (SELECT 1 FROM accepted);
$$;

COMMENT ON FUNCTION record_document_reading(text, integer, text)
    IS 'Adds a visible reading duration in seconds to the anonymous daily counter for one document slug on the current Europe/Paris day, and to the per-user counter only when usage_visibility consent is detailed. Accepts 1 to 7200 seconds and returns whether a row was recorded.';

-- Used by route: src/routes/(private)/stats/+page.server.js
CREATE OR REPLACE FUNCTION get_stats_page_data(_days integer)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
    WITH input AS (
        SELECT CASE WHEN _days IN (7, 30, 90) THEN _days ELSE 30 END AS days
    ),
    bounds AS (
        SELECT
            today_paris,
            i.days,
            (today_paris - (i.days - 1))::date AS start_day,
            ((today_paris - (i.days - 1))::timestamp AT TIME ZONE 'Europe/Paris') AS start_period,
            (today_paris::timestamp AT TIME ZONE 'Europe/Paris') AS today_start
        FROM (
            SELECT (now() AT TIME ZONE 'Europe/Paris')::date AS today_paris
        ) AS today
        CROSS JOIN input i
    ),
    live_active AS (
        SELECT
            count(*) FILTER (WHERE ua.last_seen_at >= b.today_start)::integer AS today,
            count(*) FILTER (WHERE ua.last_seen_at >= b.start_period)::integer AS period
        FROM user_activity ua
        JOIN users u ON u.id = ua.user_id AND u.is_active
        CROSS JOIN bounds b
    ),
    totals AS (
        SELECT
            (SELECT count(*)::integer FROM users WHERE is_active) AS total_users,
            (SELECT period FROM live_active) AS active_users_period,
            (SELECT today FROM live_active) AS active_users_today,
            (
                SELECT s.active_users
                FROM site_daily_stats s, bounds b
                WHERE s.day = b.today_paris - 1
            ) AS active_users_yesterday
    ),
    daily_days AS (
        SELECT (b.today_paris - (b.days - 1) + g.i)::date AS day
        FROM bounds b
        CROSS JOIN generate_series(0, 89) AS g(i)
        WHERE g.i < b.days
    ),
    daily_new_users AS (
        SELECT
            (u.created_at AT TIME ZONE 'Europe/Paris')::date AS day,
            count(*)::integer AS n
        FROM users u, bounds b
        WHERE u.is_active
          AND (u.created_at AT TIME ZONE 'Europe/Paris')::date >= b.start_day
          AND (u.created_at AT TIME ZONE 'Europe/Paris')::date <= b.today_paris
        GROUP BY 1
    ),
    daily_invitations AS (
        SELECT
            (i.created_at AT TIME ZONE 'Europe/Paris')::date AS day,
            count(*)::integer AS n
        FROM invitations i, bounds b
        WHERE (i.created_at AT TIME ZONE 'Europe/Paris')::date >= b.start_day
          AND (i.created_at AT TIME ZONE 'Europe/Paris')::date <= b.today_paris
        GROUP BY 1
    ),
    daily AS (
        SELECT jsonb_agg(
            jsonb_build_object(
                'day', to_char(d.day, 'YYYY-MM-DD'),
                'activeUsers', CASE
                    WHEN d.day = b.today_paris THEN live.today
                    ELSE s.active_users
                END,
                'newUsers', COALESCE(n.n, 0),
                'invitationsSent', COALESCE(i.n, 0)
            )
            ORDER BY d.day
        ) AS data
        FROM daily_days d
        CROSS JOIN bounds b
        CROSS JOIN live_active live
        LEFT JOIN site_daily_stats s ON s.day = d.day
        LEFT JOIN daily_new_users n ON n.day = d.day
        LEFT JOIN daily_invitations i ON i.day = d.day
    ),
    search_totals AS (
        SELECT
            count(*)::integer AS searches,
            count(DISTINCT user_id) FILTER (WHERE user_id IS NOT NULL)::integer AS active_accounts,
            count(*) FILTER (WHERE mode = 'keywords')::integer AS keywords_searches,
            count(*) FILTER (WHERE mode = 'semantic')::integer AS semantic_searches,
            count(*) FILTER (WHERE mode = 'filters')::integer AS filter_searches,
            count(*) FILTER (WHERE result_count = 0)::integer AS zero_result_searches,
            count(*) FILTER (WHERE filter_authors)::integer AS filter_authors,
            count(*) FILTER (WHERE filter_title)::integer AS filter_title,
            count(*) FILTER (WHERE filter_kind)::integer AS filter_kind,
            count(*) FILTER (WHERE content_scope = 'sources')::integer AS scope_sources,
            count(*) FILTER (WHERE content_scope = 'derivatives')::integer AS scope_derivatives,
            count(*) FILTER (WHERE content_scope = 'all')::integer AS scope_all,
            count(*) FILTER (
                WHERE NOT filter_authors
                  AND NOT filter_title
                  AND NOT filter_kind
            )::integer AS no_metadata_filter,
            COALESCE(
                round((percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms))::numeric),
                0
            )::integer AS median_duration_ms,
            COALESCE(
                round((percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms))::numeric),
                0
            )::integer AS p95_duration_ms,
            count(*) FILTER (WHERE result_count = 0)::integer AS bucket_zero,
            count(*) FILTER (WHERE result_count BETWEEN 1 AND 5)::integer AS bucket_one_to_five,
            count(*) FILTER (WHERE result_count BETWEEN 6 AND 20)::integer AS bucket_six_to_twenty,
            count(*) FILTER (WHERE result_count > 20)::integer AS bucket_more_than_twenty
        FROM documents_search_events, bounds b
        WHERE created_at >= b.start_period
    ),
    search_daily_counts AS (
        SELECT
            (created_at AT TIME ZONE 'Europe/Paris')::date AS day,
            count(*) FILTER (WHERE mode = 'keywords')::integer AS keywords,
            count(*) FILTER (WHERE mode = 'semantic')::integer AS semantic,
            count(*) FILTER (WHERE mode = 'filters')::integer AS filters
        FROM documents_search_events, bounds b
        WHERE created_at >= b.start_period
        GROUP BY 1
    ),
    search_daily AS (
        SELECT jsonb_agg(
            jsonb_build_object(
                'day', to_char(d.day, 'YYYY-MM-DD'),
                'keywords', COALESCE(k.keywords, 0),
                'semantic', COALESCE(k.semantic, 0),
                'filters', COALESCE(k.filters, 0)
            )
            ORDER BY d.day
        ) AS data
        FROM daily_days d
        LEFT JOIN search_daily_counts k ON k.day = d.day
    ),
    search_deciles AS (
        SELECT jsonb_build_object(
            'accounts', COALESCE(sum(grouped.accounts), 0)::integer,
            'totalActions', COALESCE(sum(grouped.actions), 0)::integer,
            'groups', COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'rank', grouped.decile,
                        'accounts', grouped.accounts,
                        'actions', grouped.actions
                    )
                    ORDER BY grouped.decile
                ),
                '[]'::jsonb
            )
        ) AS data
        FROM (
            SELECT
                ranked.decile,
                count(*)::integer AS accounts,
                sum(ranked.actions)::integer AS actions
            FROM (
                SELECT
                    per_user.actions,
                    ntile(10) OVER (ORDER BY per_user.actions DESC, per_user.user_id) AS decile
                FROM (
                    SELECT
                        user_id,
                        count(*)::integer AS actions
                    FROM documents_search_events, bounds b
                    WHERE user_id IS NOT NULL
                      AND created_at >= b.start_period
                    GROUP BY user_id
                ) per_user
            ) ranked
            GROUP BY ranked.decile
        ) grouped
    ),
    mcp_totals AS (
        SELECT
            count(*)::integer AS calls,
            count(*) FILTER (WHERE success)::integer AS success_calls,
            count(*) FILTER (WHERE NOT success)::integer AS error_calls,
            count(DISTINCT user_id)::integer AS active_accounts,
            COALESCE(round(sum(embedding_cost_usd), 6), 0) AS embedding_cost_usd,
            count(*) FILTER (WHERE error_stage = 'validation')::integer AS validation_errors,
            count(*) FILTER (WHERE error_stage = 'embedding')::integer AS embedding_errors,
            count(*) FILTER (WHERE error_stage = 'database')::integer AS database_errors,
            count(*) FILTER (WHERE truncated)::integer AS truncated_calls,
            count(*) FILTER (
                WHERE tool_name = 'semanticSearch'
                  AND success
                  AND result_count = 0
            )::integer AS zero_result_searches
        FROM mcp_access_log, bounds b
        WHERE created_at >= b.start_period
    ),
    mcp_daily_counts AS (
        SELECT
            (created_at AT TIME ZONE 'Europe/Paris')::date AS day,
            count(*)::integer AS calls
        FROM mcp_access_log, bounds b
        WHERE created_at >= b.start_period
        GROUP BY 1
    ),
    mcp_daily AS (
        SELECT jsonb_agg(
            jsonb_build_object(
                'day', to_char(d.day, 'YYYY-MM-DD'),
                'calls', COALESCE(c.calls, 0)
            )
            ORDER BY d.day
        ) AS data
        FROM daily_days d
        LEFT JOIN mcp_daily_counts c ON c.day = d.day
    ),
    mcp_tools AS (
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'tool', grouped.tool_name,
                    'calls', grouped.calls,
                    'successCalls', grouped.success_calls,
                    'medianDurationMs', grouped.median_duration_ms
                )
                ORDER BY grouped.calls DESC, grouped.tool_name
            ),
            '[]'::jsonb
        ) AS data
        FROM (
            SELECT
                tool_name,
                count(*)::integer AS calls,
                count(*) FILTER (WHERE success)::integer AS success_calls,
                COALESCE(
                    round((percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms))::numeric),
                    0
                )::integer AS median_duration_ms
            FROM mcp_access_log, bounds b
            WHERE created_at >= b.start_period
            GROUP BY tool_name
        ) grouped
    ),
    mcp_deciles AS (
        SELECT jsonb_build_object(
            'accounts', COALESCE(sum(grouped.accounts), 0)::integer,
            'totalActions', COALESCE(sum(grouped.actions), 0)::integer,
            'groups', COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'rank', grouped.decile,
                        'accounts', grouped.accounts,
                        'actions', grouped.actions
                    )
                    ORDER BY grouped.decile
                ),
                '[]'::jsonb
            )
        ) AS data
        FROM (
            SELECT
                ranked.decile,
                count(*)::integer AS accounts,
                sum(ranked.actions)::integer AS actions
            FROM (
                SELECT
                    per_user.actions,
                    ntile(10) OVER (ORDER BY per_user.actions DESC, per_user.user_id) AS decile
                FROM (
                    SELECT
                        user_id,
                        count(*)::integer AS actions
                    FROM mcp_access_log, bounds b
                    WHERE user_id IS NOT NULL
                      AND created_at >= b.start_period
                    GROUP BY user_id
                ) per_user
            ) ranked
            GROUP BY ranked.decile
        ) grouped
    ),
    access_totals AS (
        SELECT
            COALESCE(sum(access_count), 0)::integer AS accesses,
            COALESCE(sum(access_count) FILTER (WHERE channel = 'page'), 0)::integer AS page_accesses,
            COALESCE(sum(access_count) FILTER (WHERE channel = 'markdown'), 0)::integer AS markdown_downloads,
            COALESCE(sum(access_count) FILTER (WHERE channel = 'source_file'), 0)::integer AS source_file_downloads,
            COALESCE(sum(access_count) FILTER (WHERE channel = 'opds'), 0)::integer AS opds_downloads,
            COALESCE(
                sum(access_count) FILTER (WHERE channel IN ('markdown', 'source_file', 'opds')),
                0
            )::integer AS downloads,
            count(DISTINCT node_slug)::integer AS distinct_documents
        FROM document_access_daily_stats, bounds b
        WHERE day >= b.start_day
    ),
    reading_totals AS (
        SELECT
            COALESCE(sum(read_seconds), 0)::integer AS read_seconds,
            COALESCE(sum(reading_sessions), 0)::integer AS reading_sessions
        FROM document_reading_daily_stats, bounds b
        WHERE day >= b.start_day
    ),
    document_totals AS (
        SELECT
            a.accesses,
            a.page_accesses,
            a.markdown_downloads,
            a.source_file_downloads,
            a.opds_downloads,
            a.downloads,
            a.distinct_documents,
            (SELECT count(*)::integer FROM hierarchical_content_nodes) AS corpus_documents,
            (
                SELECT count(DISTINCT user_id)::integer
                FROM user_document_access_daily_stats, bounds b
                WHERE day >= b.start_day
            ) AS active_accounts,
            (
                SELECT count(DISTINCT user_id)::integer
                FROM user_document_reading_daily_stats, bounds b
                WHERE day >= b.start_day
            ) AS reading_active_accounts,
            r.read_seconds,
            r.reading_sessions
        FROM access_totals a, reading_totals r
    ),
    document_daily_counts AS (
        SELECT
            day,
            COALESCE(sum(access_count) FILTER (WHERE channel = 'page'), 0)::integer AS page,
            COALESCE(sum(access_count) FILTER (WHERE channel = 'markdown'), 0)::integer AS markdown,
            COALESCE(sum(access_count) FILTER (WHERE channel = 'source_file'), 0)::integer AS source_file,
            COALESCE(sum(access_count) FILTER (WHERE channel = 'opds'), 0)::integer AS opds
        FROM document_access_daily_stats, bounds b
        WHERE day >= b.start_day
        GROUP BY day
    ),
    document_daily AS (
        SELECT jsonb_agg(
            jsonb_build_object(
                'day', to_char(d.day, 'YYYY-MM-DD'),
                'page', COALESCE(c.page, 0),
                'markdown', COALESCE(c.markdown, 0),
                'sourceFile', COALESCE(c.source_file, 0),
                'opds', COALESCE(c.opds, 0)
            )
            ORDER BY d.day
        ) AS data
        FROM daily_days d
        LEFT JOIN document_daily_counts c ON c.day = d.day
    ),
    document_access_deciles AS (
        SELECT jsonb_build_object(
            'accounts', COALESCE(sum(grouped.accounts), 0)::integer,
            'totalActions', COALESCE(sum(grouped.actions), 0)::integer,
            'groups', COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'rank', grouped.decile,
                        'accounts', grouped.accounts,
                        'actions', grouped.actions
                    )
                    ORDER BY grouped.decile
                ),
                '[]'::jsonb
            )
        ) AS data
        FROM (
            SELECT
                ranked.decile,
                count(*)::integer AS accounts,
                sum(ranked.actions)::integer AS actions
            FROM (
                SELECT
                    per_user.actions,
                    ntile(10) OVER (ORDER BY per_user.actions DESC, per_user.user_id) AS decile
                FROM (
                    SELECT
                        user_id,
                        sum(access_count)::integer AS actions
                    FROM user_document_access_daily_stats, bounds b
                    WHERE day >= b.start_day
                    GROUP BY user_id
                ) per_user
            ) ranked
            GROUP BY ranked.decile
        ) grouped
    ),
    document_reading_deciles AS (
        SELECT jsonb_build_object(
            'accounts', COALESCE(sum(grouped.accounts), 0)::integer,
            'totalActions', COALESCE(sum(grouped.actions), 0)::integer,
            'groups', COALESCE(
                jsonb_agg(
                    jsonb_build_object(
                        'rank', grouped.decile,
                        'accounts', grouped.accounts,
                        'actions', grouped.actions
                    )
                    ORDER BY grouped.decile
                ),
                '[]'::jsonb
            )
        ) AS data
        FROM (
            SELECT
                ranked.decile,
                count(*)::integer AS accounts,
                sum(ranked.actions)::integer AS actions
            FROM (
                SELECT
                    per_user.actions,
                    ntile(10) OVER (ORDER BY per_user.actions DESC, per_user.user_id) AS decile
                FROM (
                    SELECT
                        user_id,
                        sum(read_seconds)::integer AS actions
                    FROM user_document_reading_daily_stats, bounds b
                    WHERE day >= b.start_day
                    GROUP BY user_id
                    HAVING sum(read_seconds) > 0
                ) per_user
            ) ranked
            GROUP BY ranked.decile
        ) grouped
    )
    SELECT jsonb_build_object(
        'totals', (
            SELECT jsonb_build_object(
                'totalUsers', total_users,
                'activeUsersPeriod', active_users_period,
                'activeUsersToday', active_users_today,
                'activeUsersYesterday', active_users_yesterday
            )
            FROM totals
        ),
        'daily', (SELECT COALESCE(data, '[]'::jsonb) FROM daily),
        'search', jsonb_build_object(
            'totals', (
                SELECT jsonb_build_object(
                    'searches', searches,
                    'activeAccounts', active_accounts,
                    'keywordsSearches', keywords_searches,
                    'semanticSearches', semantic_searches,
                    'filterSearches', filter_searches,
                    'zeroResultSearches', zero_result_searches,
                    'filterAuthors', filter_authors,
                    'filterTitle', filter_title,
                    'filterKind', filter_kind,
                    'scopeSources', scope_sources,
                    'scopeDerivatives', scope_derivatives,
                    'scopeAll', scope_all,
                    'noMetadataFilter', no_metadata_filter,
                    'medianDurationMs', median_duration_ms,
                    'p95DurationMs', p95_duration_ms,
                    'resultBuckets', jsonb_build_object(
                        'zero', bucket_zero,
                        'oneToFive', bucket_one_to_five,
                        'sixToTwenty', bucket_six_to_twenty,
                        'moreThanTwenty', bucket_more_than_twenty
                    )
                )
                FROM search_totals
            ),
            'daily', (SELECT COALESCE(data, '[]'::jsonb) FROM search_daily),
            'deciles', (SELECT data FROM search_deciles)
        ),
        'mcp', jsonb_build_object(
            'totals', (
                SELECT jsonb_build_object(
                    'calls', calls,
                    'successCalls', success_calls,
                    'errorCalls', error_calls,
                    'activeAccounts', active_accounts,
                    'embeddingCostUsd', embedding_cost_usd,
                    'validationErrors', validation_errors,
                    'embeddingErrors', embedding_errors,
                    'databaseErrors', database_errors,
                    'truncatedCalls', truncated_calls,
                    'zeroResultSearches', zero_result_searches
                )
                FROM mcp_totals
            ),
            'daily', (SELECT COALESCE(data, '[]'::jsonb) FROM mcp_daily),
            'tools', (SELECT data FROM mcp_tools),
            'deciles', (SELECT data FROM mcp_deciles)
        ),
        'documents', jsonb_build_object(
            'totals', (
                SELECT jsonb_build_object(
                    'accesses', accesses,
                    'pageAccesses', page_accesses,
                    'markdownDownloads', markdown_downloads,
                    'sourceFileDownloads', source_file_downloads,
                    'opdsDownloads', opds_downloads,
                    'downloads', downloads,
                    'distinctDocuments', distinct_documents,
                    'corpusDocuments', corpus_documents,
                    'activeAccounts', active_accounts,
                    'readingActiveAccounts', reading_active_accounts,
                    'readSeconds', read_seconds,
                    'readingSessions', reading_sessions
                )
                FROM document_totals
            ),
            'daily', (SELECT COALESCE(data, '[]'::jsonb) FROM document_daily),
            'deciles', jsonb_build_object(
                'access', (SELECT data FROM document_access_deciles),
                'reading', (SELECT data FROM document_reading_deciles)
            )
        )
    );
$$;

COMMENT ON FUNCTION get_stats_page_data(integer)
    IS 'Returns the anonymous /stats page document for 7, 30 or 90 days: active and new account totals and daily series; manual search counters, daily series and deciles; MCP call counters, daily series, per-tool breakdown and deciles; document access counters by channel, daily series, reading time totals and deciles. Deciles use only the per-user counters allowed by usage_visibility and return aggregated groups, never a user identifier.';

-- Sets import_stages.updated_at on every UPDATE. The trigger is created by
-- migration 00058; this definition is reloaded on every `pnpm migrate`.
CREATE OR REPLACE FUNCTION trigger_import_stages_before_update_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION trigger_import_stages_before_update_set_updated_at()
    IS 'Sets import_stages.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';

-- Sets imports.updated_at on every UPDATE. The trigger is created by
-- migration 00069; this definition is reloaded on every `pnpm migrate`.
CREATE OR REPLACE FUNCTION trigger_imports_before_update_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION trigger_imports_before_update_set_updated_at()
    IS 'Sets imports.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';

-- Sets import_tasks.updated_at on every UPDATE. The trigger is created by
-- migration 00059; this definition is reloaded on every `pnpm migrate`.
CREATE OR REPLACE FUNCTION trigger_import_tasks_before_update_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION trigger_import_tasks_before_update_set_updated_at()
    IS 'Sets import_tasks.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';

-- Maps a pipeline stage name to its fixed position. Used by the stage
-- transitions to compare pause requests and pending stages.
CREATE OR REPLACE FUNCTION import_stage_position(_stage TEXT)
RETURNS SMALLINT
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
    SELECT CASE _stage
        WHEN 'metadata' THEN 1::smallint
        WHEN 'markdown' THEN 2::smallint
        WHEN 'chunks' THEN 3::smallint
        WHEN 'embeddings' THEN 4::smallint
        WHEN 'index' THEN 5::smallint
    END;
$$;

COMMENT ON FUNCTION import_stage_position(text)
    IS 'Returns the fixed order of a pipeline stage, from 1 (metadata) to 5 (index); NULL for an unknown stage.';

-- Creates one import row and its five stage rows. The caller reserves the
-- import id from the identity sequence before streaming the object, so the
-- object key is already known when the row is inserted. A pause requested
-- before metadata leaves the import paused without a job.
SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS create_import_with_stages(BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS create_import_with_stages(BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS create_import_with_stages(BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TIMESTAMPTZ, INT, INT);
DROP FUNCTION IF EXISTS create_import_with_stages(BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, INT, INT);
DROP FUNCTION IF EXISTS create_import_with_stages(BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, INT, INT, TEXT);

SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION create_import_with_stages(
    _import_id BIGINT,
    _owner_user_id TEXT,
    _source_file_name TEXT,
    _source_content_type TEXT,
    _source_byte_size BIGINT,
    _source_sha256 TEXT,
    _source_object_key TEXT,
    _root_nanoid TEXT DEFAULT NULL,
    _pause_at_stage TEXT DEFAULT NULL,
    _requested_at TIMESTAMPTZ DEFAULT NULL,
    _max_documents INT DEFAULT NULL,
    _max_chunks_per_document INT DEFAULT NULL,
    _source_url TEXT DEFAULT NULL,
    _speaker_attribution TEXT DEFAULT 'text'
) RETURNS JSONB
LANGUAGE sql
AS $$
    WITH inserted_import AS (
        INSERT INTO imports (
            id,
            owner_user_id,
            source_file_name,
            source_content_type,
            source_byte_size,
            source_sha256,
            source_object_key,
            root_nanoid,
            state,
            pause_at_stage,
            requested_at,
            max_documents,
            max_chunks_per_document,
            source_url,
            speaker_attribution
        )
        OVERRIDING SYSTEM VALUE
        VALUES (
            _import_id,
            _owner_user_id,
            _source_file_name,
            _source_content_type,
            _source_byte_size,
            _source_sha256,
            _source_object_key,
            COALESCE(_root_nanoid, generate_nanoid(10)),
            CASE WHEN _pause_at_stage = 'metadata' THEN 'paused' ELSE 'pending' END,
            _pause_at_stage,
            COALESCE(_requested_at, now()),
            _max_documents,
            _max_chunks_per_document,
            _source_url,
            CASE WHEN _source_url IS NOT NULL THEN _speaker_attribution END
        )
        RETURNING *
    ),
    inserted_stages AS (
        INSERT INTO import_stages (import_id, stage, position, state, result)
        SELECT
            i.id,
            s.stage,
            s.position,
            'pending',
            '{}'::jsonb
        FROM inserted_import i
        CROSS JOIN (VALUES
            ('metadata', 1::smallint),
            ('markdown', 2::smallint),
            ('chunks', 3::smallint),
            ('embeddings', 4::smallint),
            ('index', 5::smallint)
        ) AS s(stage, position)
        RETURNING id
    )
    SELECT jsonb_build_object(
        'id', i.id::text,
        'owner_user_id', i.owner_user_id,
        'source_file_name', i.source_file_name,
        'source_content_type', i.source_content_type,
        'source_byte_size', i.source_byte_size,
        'source_sha256', i.source_sha256,
        'source_object_key', i.source_object_key,
        'source_url', i.source_url,
        'speaker_attribution', i.speaker_attribution,
        'root_nanoid', i.root_nanoid,
        'state', i.state,
        'pause_at_stage', i.pause_at_stage,
        'max_documents', i.max_documents,
        'max_chunks_per_document', i.max_chunks_per_document,
        'requested_at', to_char(i.requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'created_at', to_char(i.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    )
    FROM inserted_import i
    WHERE (SELECT count(*) FROM inserted_stages) >= 0;
$$;

COMMENT ON FUNCTION create_import_with_stages(
    BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, INT, INT, TEXT, TEXT
)
    IS 'Inserts one imports row with the supplied reserved id, requested_at (default now), optional test limits max_documents and max_chunks_per_document, and its five import_stages rows (position 1..5). A YouTube video gives _source_url and NULL file values; _speaker_attribution is stored only for a video. A pause_at_stage of metadata starts the import paused; other pause requests are stored. Returns the created import summary as JSONB.';

-- Creates the import and enqueues the first metadata job in the same
-- transaction. An import paused before metadata gets no job until resume.
SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS create_import_with_stages_and_first_job(BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS create_import_with_stages_and_first_job(BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS create_import_with_stages_and_first_job(BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TIMESTAMPTZ, INT, INT);
DROP FUNCTION IF EXISTS create_import_with_stages_and_first_job(BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, INT, INT);
DROP FUNCTION IF EXISTS create_import_with_stages_and_first_job(BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, INT, INT, TEXT);

SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION create_import_with_stages_and_first_job(
    _import_id BIGINT,
    _owner_user_id TEXT,
    _source_file_name TEXT,
    _source_content_type TEXT,
    _source_byte_size BIGINT,
    _source_sha256 TEXT,
    _source_object_key TEXT,
    _root_nanoid TEXT DEFAULT NULL,
    _pause_at_stage TEXT DEFAULT NULL,
    _requested_at TIMESTAMPTZ DEFAULT NULL,
    _max_documents INT DEFAULT NULL,
    _max_chunks_per_document INT DEFAULT NULL,
    _source_url TEXT DEFAULT NULL,
    _speaker_attribution TEXT DEFAULT 'text'
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_created JSONB;
    v_job_id BIGINT;
BEGIN
    v_created := create_import_with_stages(
        _import_id => _import_id,
        _owner_user_id => _owner_user_id,
        _source_file_name => _source_file_name,
        _source_content_type => _source_content_type,
        _source_byte_size => _source_byte_size,
        _source_sha256 => _source_sha256,
        _source_object_key => _source_object_key,
        _root_nanoid => _root_nanoid,
        _pause_at_stage => _pause_at_stage,
        _requested_at => _requested_at,
        _max_documents => _max_documents,
        _max_chunks_per_document => _max_chunks_per_document,
        _source_url => _source_url,
        _speaker_attribution => _speaker_attribution
    );

    IF v_created->>'state' = 'paused' THEN
        RETURN v_created || jsonb_build_object('next_stage', NULL, 'job_id', NULL);
    END IF;

    INSERT INTO jobs (kind, queue, payload)
    VALUES (
        'import.stage',
        'import',
        jsonb_build_object('importId', v_created->>'id', 'stage', 'metadata')
    )
    RETURNING id INTO v_job_id;

    RETURN v_created || jsonb_build_object('next_stage', 'metadata', 'job_id', v_job_id::text);
END;
$$;

COMMENT ON FUNCTION create_import_with_stages_and_first_job(
    BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, INT, INT, TEXT, TEXT
)
    IS 'Calls create_import_with_stages and inserts the first import.stage metadata job in the same transaction. Returns the import summary plus next_stage and job_id; a paused import gets no job.';

-- Schedules the next pending stage after _after_position. Pending stages
-- without a handler before the next handled stage are marked skipped with
-- reason handler_not_available. When no handled stage remains, the import
-- stays pending and waits for a later deployment. A pause request at or before
-- the next handled stage sets the import paused without creating a job. The
-- caller must hold the import row lock (FOR UPDATE).
CREATE OR REPLACE FUNCTION schedule_next_import_stage(
    _import_id BIGINT,
    _after_position SMALLINT,
    _handled_stages TEXT[]
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_next import_stages%ROWTYPE;
    v_pause_position SMALLINT;
    v_job_id BIGINT;
    v_skipped JSONB;
BEGIN
    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.state = 'cancelled' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_cancelled', 'state', v_import.state);
    END IF;

    IF v_import.pause_at_stage IS NOT NULL
       AND import_stage_position(v_import.pause_at_stage) <= _after_position THEN
        UPDATE imports
           SET pause_at_stage = NULL
         WHERE id = _import_id
         RETURNING * INTO v_import;
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM import_stages s
         WHERE s.import_id = _import_id
           AND s.position > _after_position
           AND s.state = 'pending'
    ) THEN
        UPDATE imports
           SET state = 'succeeded',
               finished_at = now(),
               last_error = NULL
         WHERE id = _import_id
         RETURNING * INTO v_import;

        RETURN jsonb_build_object(
            'ok', true,
            'state', v_import.state,
            'next_stage', NULL,
            'job_id', NULL,
            'skipped_stages', '[]'::jsonb
        );
    END IF;

    SELECT s.* INTO v_next
      FROM import_stages s
     WHERE s.import_id = _import_id
       AND s.position > _after_position
       AND s.state = 'pending'
       AND (_handled_stages IS NULL OR s.stage = ANY(_handled_stages))
     ORDER BY s.position
     LIMIT 1;

    IF NOT FOUND THEN
        UPDATE imports
           SET state = CASE WHEN v_import.state = 'paused' THEN 'paused' ELSE 'pending' END,
               finished_at = NULL,
               last_error = NULL
         WHERE id = _import_id
         RETURNING * INTO v_import;

        RETURN jsonb_build_object(
            'ok', true,
            'state', v_import.state,
            'next_stage', NULL,
            'job_id', NULL,
            'skipped_stages', '[]'::jsonb,
            'waiting_for_handler', true
        );
    END IF;

    IF v_import.pause_at_stage IS NOT NULL THEN
        v_pause_position := import_stage_position(v_import.pause_at_stage);

        IF v_pause_position > _after_position AND v_pause_position <= v_next.position THEN
            UPDATE imports
               SET state = 'paused',
                   finished_at = NULL,
                   last_error = NULL
             WHERE id = _import_id
             RETURNING * INTO v_import;

            RETURN jsonb_build_object(
                'ok', true,
                'state', 'paused',
                'next_stage', v_next.stage,
                'job_id', NULL,
                'skipped_stages', '[]'::jsonb
            );
        END IF;
    END IF;

    WITH skipped AS (
        UPDATE import_stages
           SET state = 'skipped',
               result = CASE
                   WHEN result = '{}'::jsonb THEN jsonb_build_object('reason', 'handler_not_available')
                   ELSE result
               END,
               updated_at = now()
         WHERE import_id = _import_id
           AND position > _after_position
           AND position < v_next.position
           AND state = 'pending'
           AND _handled_stages IS NOT NULL
           AND NOT (stage = ANY(_handled_stages))
        RETURNING stage
    )
    SELECT COALESCE(jsonb_agg(stage ORDER BY stage), '[]'::jsonb) INTO v_skipped FROM skipped;

    INSERT INTO jobs (kind, queue, payload)
    VALUES (
        'import.stage',
        'import',
        jsonb_build_object('importId', _import_id::text, 'stage', v_next.stage)
    )
    RETURNING id INTO v_job_id;

    UPDATE imports
       SET state = 'pending',
           finished_at = NULL,
           last_error = NULL
     WHERE id = _import_id
     RETURNING * INTO v_import;

    RETURN jsonb_build_object(
        'ok', true,
        'state', v_import.state,
        'next_stage', v_next.stage,
        'job_id', v_job_id::text,
        'skipped_stages', v_skipped
    );
END;
$$;

COMMENT ON FUNCTION schedule_next_import_stage(BIGINT, SMALLINT, TEXT[])
    IS 'Selects the next pending handled import stage after a position and inserts its import.stage job in the same transaction. Pending stages without a handler between the current and next handled stage become skipped with reason handler_not_available. Without a later handled stage, remaining stages stay pending and the import stays pending with no job. A pause_at_stage at or before the next handled stage pauses the import. Returns a JSONB summary with ok, state, next_stage, job_id and skipped_stages.';

-- Starts one import stage for the worker. Returns status running with the
-- import and stage JSONB documents, paused when a scheduled pause or a pause
-- now request stops the job before it starts, waiting_confirmation, or
-- already_completed for a stage that already finished. A failed stage can be
-- claimed again by a job retry; errors are cleared.
CREATE OR REPLACE FUNCTION start_import_stage(
    _import_id BIGINT,
    _stage TEXT
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_stage import_stages%ROWTYPE;
    v_status TEXT;
BEGIN
    IF import_stage_position(_stage) IS NULL THEN
        RAISE EXCEPTION 'Unknown import stage: %', _stage;
    END IF;

    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Import % not found', _import_id;
    END IF;

    SELECT * INTO v_stage
      FROM import_stages
     WHERE import_id = _import_id
       AND stage = _stage
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Import stage %/% not found', _import_id, _stage;
    END IF;

    IF v_import.state = 'cancelled' THEN
        v_status := 'cancelled';
    ELSIF v_stage.state IN ('succeeded', 'skipped') OR v_import.state = 'succeeded' THEN
        v_status := 'already_completed';
    ELSIF v_import.state = 'waiting_confirmation' THEN
        v_status := 'waiting_confirmation';
    ELSIF v_import.state = 'paused'
       OR v_import.pause_at_stage = _stage
       OR v_import.pause_now_requested_at IS NOT NULL THEN
        IF v_import.state <> 'paused' THEN
            UPDATE imports
               SET state = 'paused',
                   finished_at = NULL,
                   last_error = NULL
             WHERE id = _import_id
             RETURNING * INTO v_import;
        END IF;
        v_status := 'paused';
    ELSE
        UPDATE import_stages
           SET state = 'running',
               error = NULL,
               progress = NULL,
               started_at = now(),
               finished_at = NULL,
               updated_at = now()
         WHERE id = v_stage.id
         RETURNING * INTO v_stage;

        UPDATE imports
           SET state = 'running',
               started_at = COALESCE(started_at, now()),
               finished_at = NULL,
               last_error = NULL
         WHERE id = _import_id
         RETURNING * INTO v_import;

        v_status := 'running';
    END IF;

    RETURN jsonb_build_object(
        'status', v_status,
        'import', jsonb_build_object(
            'id', v_import.id::text,
            'owner_user_id', v_import.owner_user_id,
            'source_file_name', v_import.source_file_name,
            'source_content_type', v_import.source_content_type,
            'source_byte_size', v_import.source_byte_size,
            'source_sha256', v_import.source_sha256,
            'source_object_key', v_import.source_object_key,
            'source_url', v_import.source_url,
            'confirmed_authors', v_import.confirmed_authors,
            'speaker_attribution', v_import.speaker_attribution,
            'root_nanoid', v_import.root_nanoid,
            'title', v_import.title,
            'title_slug', v_import.title_slug,
            'root_slug', v_import.root_slug,
            'state', v_import.state,
            'pause_at_stage', v_import.pause_at_stage,
            'pause_now_requested_at', CASE
                WHEN v_import.pause_now_requested_at IS NULL THEN NULL
                ELSE to_char(v_import.pause_now_requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            END,
            'max_documents', v_import.max_documents,
            'max_chunks_per_document', v_import.max_chunks_per_document,
            'slug_conflict_root_nanoid', v_import.slug_conflict_root_nanoid,
            'slug_confirmed_at', CASE
                WHEN v_import.slug_confirmed_at IS NULL THEN NULL
                ELSE to_char(v_import.slug_confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            END,
            'root_deleted_at', CASE
                WHEN v_import.root_deleted_at IS NULL THEN NULL
                ELSE to_char(v_import.root_deleted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            END
        ),
        'stage', jsonb_build_object(
            'id', v_stage.id::text,
            'stage', v_stage.stage,
            'position', v_stage.position,
            'state', v_stage.state,
            'cache_key', v_stage.cache_key,
            'artifact_prefix', v_stage.artifact_prefix,
            'batch_id', v_stage.batch_id::text,
            'result', v_stage.result,
            'error', v_stage.error,
            'started_at', CASE
                WHEN v_stage.started_at IS NULL THEN NULL
                ELSE to_char(v_stage.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            END,
            'finished_at', CASE
                WHEN v_stage.finished_at IS NULL THEN NULL
                ELSE to_char(v_stage.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            END
        )
    );
END;
$$;

COMMENT ON FUNCTION start_import_stage(BIGINT, TEXT)
    IS 'Marks one import stage running and the import running, returning JSONB {status, import, stage}. Returns status already_completed when the stage already succeeded or was skipped, paused when the import is paused or a pause stops it before start, and waiting_confirmation for a slug conflict or for authors to confirm. A failed stage can be retried and clears its error.';

-- Marks one stage succeeded, records its cache artifacts and result, applies
-- metadata fields when the stage is metadata, stops when an administrator must
-- confirm something, and schedules the next handled stage in the same transaction.
SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS complete_import_stage_and_enqueue_next(BIGINT, TEXT, TEXT, TEXT, JSONB, TEXT[], TEXT, TEXT, TEXT, TEXT);

SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION complete_import_stage_and_enqueue_next(
    _import_id BIGINT,
    _stage TEXT,
    _cache_key TEXT,
    _artifact_prefix TEXT,
    _result JSONB DEFAULT '{}'::jsonb,
    _handled_stages TEXT[] DEFAULT NULL,
    _title TEXT DEFAULT NULL,
    _title_slug TEXT DEFAULT NULL,
    _root_slug TEXT DEFAULT NULL,
    _slug_conflict_root_nanoid TEXT DEFAULT NULL,
    _authors_confirmation_required BOOLEAN DEFAULT FALSE
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_stage import_stages%ROWTYPE;
    v_scheduled JSONB;
    v_reindex_job_id BIGINT;
    v_now TIMESTAMPTZ := now();
BEGIN
    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.state = 'cancelled' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_cancelled', 'state', v_import.state);
    END IF;

    SELECT * INTO v_stage
      FROM import_stages
     WHERE import_id = _import_id
       AND stage = _stage
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'stage_not_found');
    END IF;

    IF v_stage.state = 'succeeded' THEN
        RETURN jsonb_build_object(
            'ok', true,
            'already_completed', true,
            'state', v_import.state,
            'stage', _stage
        );
    END IF;

    IF v_stage.state <> 'running' THEN
        RAISE EXCEPTION 'Import stage %/% is not running (state: %)', _import_id, _stage, v_stage.state;
    END IF;

    UPDATE import_stages
       SET state = 'succeeded',
           cache_key = COALESCE(_cache_key, cache_key),
           artifact_prefix = COALESCE(_artifact_prefix, artifact_prefix),
           result = COALESCE(_result, '{}'::jsonb),
           error = NULL,
           started_at = COALESCE(started_at, v_now),
           finished_at = v_now,
           updated_at = v_now
     WHERE id = v_stage.id;

    IF _stage = 'index' THEN
        UPDATE imports
           SET root_deleted_at = NULL
         WHERE id = _import_id
           AND root_deleted_at IS NOT NULL;
    END IF;

    IF _stage = 'metadata' THEN
        UPDATE imports
           SET title = COALESCE(_title, title),
               title_slug = COALESCE(_title_slug, title_slug),
               root_slug = COALESCE(_root_slug, root_slug),
               slug_conflict_root_nanoid = _slug_conflict_root_nanoid,
               slug_confirmed_at = NULL,
               authors_confirmation_required =
                   COALESCE(_authors_confirmation_required, FALSE) AND confirmed_authors IS NULL
         WHERE id = _import_id
         RETURNING * INTO v_import;

        IF v_import.slug_conflict_root_nanoid IS NOT NULL OR v_import.authors_confirmation_required THEN
            UPDATE imports
               SET state = 'waiting_confirmation',
                   finished_at = NULL,
                   last_error = NULL
             WHERE id = _import_id
             RETURNING * INTO v_import;

            RETURN jsonb_build_object(
                'ok', true,
                'state', 'waiting_confirmation',
                'stage', _stage,
                'next_stage', NULL,
                'job_id', NULL,
                'skipped_stages', '[]'::jsonb,
                'slug_conflict_root_nanoid', v_import.slug_conflict_root_nanoid,
                'authors_confirmation_required', v_import.authors_confirmation_required
            );
        END IF;
    END IF;

    v_scheduled := schedule_next_import_stage(_import_id, v_stage.position, _handled_stages);

    IF _stage = 'index'
       AND v_scheduled->>'ok' = 'true'
       AND v_scheduled->>'state' = 'succeeded' THEN
        INSERT INTO jobs (kind, payload)
        VALUES ('bm25.reindex', '{}'::jsonb)
        RETURNING id INTO v_reindex_job_id;

        UPDATE import_stages
           SET result = result || jsonb_build_object(
                   'reindex', 'queued',
                   'reindex_job_id', v_reindex_job_id::text
               )
         WHERE id = v_stage.id;

        v_scheduled := v_scheduled || jsonb_build_object(
            'reindex', 'queued',
            'reindex_job_id', v_reindex_job_id::text
        );
    END IF;

    RETURN v_scheduled || jsonb_build_object('stage', _stage);
END;
$$;

COMMENT ON FUNCTION complete_import_stage_and_enqueue_next(
    BIGINT, TEXT, TEXT, TEXT, JSONB, TEXT[], TEXT, TEXT, TEXT, TEXT, BOOLEAN
)
    IS 'Marks a running import stage succeeded with its cache key, artifact prefix and result JSONB. For the metadata stage it stores title, title_slug, root_slug and slug_conflict_root_nanoid, clears slug_confirmed_at, and sets the import waiting_confirmation when a conflict exists or when the authors need a confirmation that nobody gave yet. Otherwise it calls schedule_next_import_stage in the same transaction. When the completed index stage makes the import succeed, it also clears imports.root_deleted_at, inserts a bm25.reindex job and stores its id on the stage result. Returns the scheduling JSONB summary with ok and stage.';

-- Marks one stage failed and records the failure on the import. The job queue
-- retries the job according to its attempts and backoff; start_import_stage
-- allows a retry to clear the error and run the stage again.
CREATE OR REPLACE FUNCTION fail_import_stage(
    _import_id BIGINT,
    _stage TEXT,
    _error TEXT
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_error TEXT := left(COALESCE(_error, ''), 2000);
    v_now TIMESTAMPTZ := now();
BEGIN
    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.state = 'cancelled' THEN
        RETURN jsonb_build_object(
            'ok', false,
            'reason', 'import_cancelled',
            'state', v_import.state,
            'stage', _stage
        );
    END IF;

    UPDATE import_stages
       SET state = 'failed',
           error = v_error,
           started_at = COALESCE(started_at, v_now),
           finished_at = v_now,
           updated_at = v_now
     WHERE import_id = _import_id
       AND stage = _stage
       AND state <> 'succeeded';

    UPDATE imports
       SET state = 'failed',
           last_error = v_error,
           finished_at = v_now
     WHERE id = _import_id
     RETURNING * INTO v_import;

    RETURN jsonb_build_object(
        'ok', true,
        'state', v_import.state,
        'stage', _stage,
        'error', v_error
    );
END;
$$;

COMMENT ON FUNCTION fail_import_stage(BIGINT, TEXT, TEXT)
    IS 'Marks the given import stage failed and stores the truncated error on the stage and on the import. Sets imports.state = failed and finished_at. Returns JSONB {ok, state, stage, error}. The worker job remains responsible for retry attempts.';

-- Confirms a readable title slug conflict and continues the pipeline from the
-- stage after metadata. Returns {ok:false, reason} when the import is not
-- waiting for confirmation.
CREATE OR REPLACE FUNCTION confirm_import_slug(
    _import_id BIGINT,
    _handled_stages TEXT[] DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_scheduled JSONB;
BEGIN
    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.state <> 'waiting_confirmation' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_waiting_confirmation');
    END IF;

    IF v_import.slug_conflict_root_nanoid IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'no_slug_conflict');
    END IF;

    UPDATE imports
       SET slug_confirmed_at = now(),
           last_error = NULL
     WHERE id = _import_id
     RETURNING * INTO v_import;

    IF v_import.authors_confirmation_required THEN
        RETURN jsonb_build_object(
            'ok', true,
            'confirmed', true,
            'state', v_import.state,
            'next_stage', NULL,
            'job_id', NULL
        );
    END IF;

    v_scheduled := schedule_next_import_stage(_import_id, 1::smallint, _handled_stages);

    RETURN v_scheduled || jsonb_build_object('confirmed', true);
END;
$$;

COMMENT ON FUNCTION confirm_import_slug(BIGINT, TEXT[])
    IS 'Confirms the slug conflict of one import in waiting_confirmation, sets slug_confirmed_at and calls schedule_next_import_stage after metadata (position 1) with the handled stages. The import keeps waiting when its authors also need a confirmation. Returns {ok:false, reason} when the import is not waiting_confirmation or has no conflict.';

-- Stores the authors that an administrator confirmed or corrected. An import that
-- waits for them continues. An import that is paused or finished only stores them:
-- the markdown stage reads them at its next run.
CREATE OR REPLACE FUNCTION confirm_import_authors(
    _import_id BIGINT,
    _authors TEXT[],
    _handled_stages TEXT[] DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_scheduled JSONB;
BEGIN
    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.source_url IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'authors_not_editable');
    END IF;

    IF COALESCE(cardinality(_authors), 0) = 0 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'authors_required');
    END IF;

    IF v_import.state IN ('pending', 'running') THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_has_active_job');
    END IF;

    UPDATE imports
       SET confirmed_authors = _authors,
           authors_confirmation_required = FALSE
     WHERE id = _import_id
     RETURNING * INTO v_import;

    IF v_import.state <> 'waiting_confirmation'
       OR (v_import.slug_conflict_root_nanoid IS NOT NULL AND v_import.slug_confirmed_at IS NULL) THEN
        RETURN jsonb_build_object(
            'ok', true,
            'authors', to_jsonb(v_import.confirmed_authors),
            'state', v_import.state,
            'next_stage', NULL,
            'job_id', NULL
        );
    END IF;

    v_scheduled := schedule_next_import_stage(_import_id, 1::smallint, _handled_stages);

    RETURN v_scheduled || jsonb_build_object('authors', to_jsonb(v_import.confirmed_authors));
END;
$$;

COMMENT ON FUNCTION confirm_import_authors(BIGINT, TEXT[], TEXT[])
    IS 'Stores the confirmed authors of one YouTube import. An import in waiting_confirmation then continues after metadata (position 1), unless a slug conflict still waits. A paused or finished import keeps its state, and the markdown stage uses the authors at its next run. Returns {ok:false, reason} for an unknown import, an uploaded file, an empty list, or a pending or running import.';

-- Requests a pause before a stage that has not started. The current stage may
-- finish; schedule_next_import_stage or start_import_stage stops before the
-- requested stage.
CREATE OR REPLACE FUNCTION pause_import_before_stage(
    _import_id BIGINT,
    _stage TEXT
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_stage import_stages%ROWTYPE;
BEGIN
    IF import_stage_position(_stage) IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'unknown_stage');
    END IF;

    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.state IN ('succeeded', 'failed', 'cancelled') THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_already_finished');
    END IF;

    SELECT * INTO v_stage
      FROM import_stages
     WHERE import_id = _import_id
       AND stage = _stage
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'unknown_stage');
    END IF;

    IF v_stage.state <> 'pending' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'stage_already_started');
    END IF;

    UPDATE imports
       SET pause_at_stage = _stage
     WHERE id = _import_id
     RETURNING * INTO v_import;

    RETURN jsonb_build_object(
        'ok', true,
        'state', v_import.state,
        'pause_at_stage', v_import.pause_at_stage
    );
END;
$$;

COMMENT ON FUNCTION pause_import_before_stage(BIGINT, TEXT)
    IS 'Stores imports.pause_at_stage for a stage whose import_stages row is still pending. Refuses unknown imports, finished imports and a stage already running, paused, succeeded, failed or skipped. Returns JSONB {ok, state, pause_at_stage} or {ok:false, reason}. The import state changes to paused when the pipeline reaches the target stage.';

-- Resumes a paused import or cancels a pending pause request. A stage paused
-- by a pause now request is reset to pending, so the same stage runs again and
-- reuses its cache.
CREATE OR REPLACE FUNCTION resume_import_stage(
    _import_id BIGINT,
    _handled_stages TEXT[] DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_scheduled JSONB;
    v_had_pause BOOLEAN;
    v_had_pause_now BOOLEAN;
BEGIN
    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.state IN ('succeeded', 'failed', 'cancelled') THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_already_finished');
    END IF;

    IF v_import.state = 'waiting_confirmation' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_waiting_confirmation');
    END IF;

    IF v_import.state <> 'paused' THEN
        IF v_import.pause_at_stage IS NOT NULL OR v_import.pause_now_requested_at IS NOT NULL THEN
            v_had_pause := v_import.pause_at_stage IS NOT NULL;
            v_had_pause_now := v_import.pause_now_requested_at IS NOT NULL;

            UPDATE imports
               SET pause_at_stage = NULL,
                   pause_now_requested_at = NULL
             WHERE id = _import_id
             RETURNING * INTO v_import;

            RETURN jsonb_build_object(
                'ok', true,
                'state', v_import.state,
                'pause_at_stage', NULL,
                'cleared_pause', v_had_pause,
                'cleared_pause_now', v_had_pause_now,
                'next_stage', NULL,
                'job_id', NULL
            );
        END IF;

        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_paused');
    END IF;

    UPDATE import_stages
       SET state = 'pending',
           error = NULL,
           started_at = NULL,
           finished_at = NULL,
           updated_at = now()
     WHERE import_id = _import_id
       AND state = 'paused';

    UPDATE imports
       SET state = 'pending',
           pause_at_stage = NULL,
           pause_now_requested_at = NULL,
           finished_at = NULL,
           last_error = NULL
     WHERE id = _import_id
     RETURNING * INTO v_import;

    v_scheduled := schedule_next_import_stage(_import_id, 0::smallint, _handled_stages);

    RETURN v_scheduled || jsonb_build_object('resumed', true);
END;
$$;

COMMENT ON FUNCTION resume_import_stage(BIGINT, TEXT[])
    IS 'Clears pause_at_stage and pause_now_requested_at. A paused import resets any paused stage to pending, sets the import pending and calls schedule_next_import_stage from position 0 with the handled stages, enqueueing the next handled job. On a running or pending import it only cancels a pending pause_at_stage or pause now request. Returns JSONB {ok:false, reason} for finished, waiting_confirmation or non-paused imports without a pending request.';

-- Requests an immediate pause at the next stage checkpoint. When a stage is
-- running, the worker checks imports.pause_now_requested_at at its checkpoints
-- and calls pause_import_stage_now. When no stage is running, the import pauses
-- immediately and a queued job performs no work.
SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS request_import_break(BIGINT);

SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION request_import_pause_now(_import_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_has_running_stage BOOLEAN;
BEGIN
    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.state IN ('succeeded', 'failed', 'cancelled') THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_already_finished');
    END IF;

    IF v_import.state = 'waiting_confirmation' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_waiting_confirmation');
    END IF;

    IF v_import.state = 'paused' THEN
        RETURN jsonb_build_object(
            'ok', true,
            'state', 'paused',
            'pause_now_requested', v_import.pause_now_requested_at IS NOT NULL,
            'has_running_stage', false,
            'requested_at', CASE
                WHEN v_import.pause_now_requested_at IS NULL THEN NULL
                ELSE to_char(v_import.pause_now_requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            END
        );
    END IF;

    SELECT EXISTS (
        SELECT 1
          FROM import_stages s
         WHERE s.import_id = _import_id
           AND s.state = 'running'
    ) INTO v_has_running_stage;

    UPDATE imports
       SET pause_now_requested_at = COALESCE(pause_now_requested_at, now()),
           state = CASE WHEN v_has_running_stage THEN 'running' ELSE 'paused' END,
           finished_at = CASE WHEN v_has_running_stage THEN finished_at ELSE NULL END,
           last_error = NULL
     WHERE id = _import_id
     RETURNING * INTO v_import;

    RETURN jsonb_build_object(
        'ok', true,
        'state', v_import.state,
        'pause_now_requested', true,
        'has_running_stage', v_has_running_stage,
        'requested_at', to_char(v_import.pause_now_requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    );
END;
$$;

COMMENT ON FUNCTION request_import_pause_now(BIGINT)
    IS 'Sets imports.pause_now_requested_at for an active import. When a stage is running the import stays running until the worker reaches a checkpoint; otherwise the import becomes paused immediately. Refuses finished and waiting_confirmation imports. Returns JSONB {ok, state, pause_now_requested, has_running_stage, requested_at}.';

-- Marks a running stage paused after the worker observes a pause now request.
-- The stage keeps its cache and can run again from resume.
SET LOCAL client_min_messages = warning;

DROP FUNCTION IF EXISTS interrupt_import_stage(BIGINT, TEXT);

SET LOCAL client_min_messages = notice;

CREATE OR REPLACE FUNCTION pause_import_stage_now(
    _import_id BIGINT,
    _stage TEXT
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_stage import_stages%ROWTYPE;
BEGIN
    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.state = 'cancelled' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_cancelled', 'state', v_import.state);
    END IF;

    SELECT * INTO v_stage
      FROM import_stages
     WHERE import_id = _import_id
       AND stage = _stage
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'unknown_stage');
    END IF;

    IF v_stage.state = 'succeeded' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'stage_already_finished');
    END IF;

    IF v_stage.state NOT IN ('running', 'paused') THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'stage_not_running');
    END IF;

    UPDATE import_stages
       SET state = 'paused',
           error = NULL,
           finished_at = NULL,
           updated_at = now()
     WHERE id = v_stage.id;

    UPDATE imports
       SET state = 'paused',
           finished_at = NULL,
           last_error = NULL
     WHERE id = _import_id
     RETURNING * INTO v_import;

    RETURN jsonb_build_object(
        'ok', true,
        'state', v_import.state,
        'stage', _stage,
        'stage_state', 'paused'
    );
END;
$$;

COMMENT ON FUNCTION pause_import_stage_now(BIGINT, TEXT)
    IS 'Marks a running (or already paused) import stage paused without marking it failed, and sets the import paused. Keeps artifacts and cache for resume. Returns JSONB {ok, state, stage, stage_state} or {ok:false, reason} for unknown, finished or non-running stages.';

-- Cancels an active import permanently. Remaining pending, running and paused
-- stages and tasks become skipped with reason import_cancelled. Active batches
-- are cancelled and pending jobs become failed with import cancelled. Running
-- jobs stop at their next checkpoint. Cache, costs and history stay.
CREATE OR REPLACE FUNCTION cancel_import(_import_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_now TIMESTAMPTZ := now();
    v_cancelled_batches INTEGER := 0;
    v_stopped_jobs INTEGER := 0;
    v_skipped_stages INTEGER := 0;
    v_skipped_tasks INTEGER := 0;
BEGIN
    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.state IN ('succeeded', 'failed', 'cancelled') THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_already_finished', 'state', v_import.state);
    END IF;

    UPDATE job_batches batch
       SET state = 'cancelled',
           error = 'import cancelled',
           finished_at = COALESCE(batch.finished_at, v_now),
           updated_at = v_now
     WHERE batch.state IN ('running', 'finalizing')
       AND (
           batch.id IN (
               SELECT job.batch_id
                 FROM jobs job
                WHERE job.batch_id IS NOT NULL
                  AND job.payload->>'importId' = _import_id::text
           )
           OR batch.finalize_job_id IN (
               SELECT job.id
                 FROM jobs job
                WHERE job.payload->>'importId' = _import_id::text
           )
       );
    GET DIAGNOSTICS v_cancelled_batches = ROW_COUNT;

    UPDATE jobs
       SET state = 'failed',
           transient_payload = '{}'::jsonb,
           last_error = 'import cancelled',
           locked_at = NULL,
           locked_by = NULL,
           finished_at = v_now
     WHERE payload->>'importId' = _import_id::text
       AND state = 'pending';
    GET DIAGNOSTICS v_stopped_jobs = ROW_COUNT;

    UPDATE import_stages
       SET state = 'skipped',
           result = result || jsonb_build_object('reason', 'import_cancelled'),
           error = NULL,
           finished_at = COALESCE(finished_at, v_now),
           updated_at = v_now
     WHERE import_id = _import_id
       AND state IN ('pending', 'running', 'paused');
    GET DIAGNOSTICS v_skipped_stages = ROW_COUNT;

    UPDATE import_tasks task
       SET state = 'skipped',
           result = task.result || jsonb_build_object('reason', 'import_cancelled'),
           error = NULL,
           finished_at = COALESCE(task.finished_at, v_now),
           updated_at = v_now
      FROM import_stages stage
     WHERE task.stage_id = stage.id
       AND stage.import_id = _import_id
       AND task.state IN ('pending', 'running', 'paused');
    GET DIAGNOSTICS v_skipped_tasks = ROW_COUNT;

    UPDATE imports
       SET state = 'cancelled',
           pause_at_stage = NULL,
           pause_now_requested_at = NULL,
           finished_at = v_now,
           last_error = NULL
     WHERE id = _import_id
     RETURNING * INTO v_import;

    RETURN jsonb_build_object(
        'ok', true,
        'state', v_import.state,
        'cancelled_at', to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'cancelled_batches', v_cancelled_batches,
        'stopped_jobs', v_stopped_jobs,
        'skipped_stages', v_skipped_stages,
        'skipped_tasks', v_skipped_tasks
    );
END;
$$;

COMMENT ON FUNCTION cancel_import(BIGINT)
    IS 'Cancels an active import permanently: sets state cancelled and finished_at, clears pause fields, marks active batches cancelled, pending jobs failed with import cancelled, and pending/running/paused stages and tasks skipped with reason import_cancelled. Running jobs stop at their next checkpoint. Returns {ok:false, reason} for unknown or finished imports, or {ok:true, state, cancelled_at, cancelled_batches, stopped_jobs, skipped_stages, skipped_tasks}.';

-- Resets one stage and all later stages to pending for a rerun and enqueues
-- the next handled stage. Past cost_entries rows and cache artifacts are kept.
-- Any active job whose payload carries the importId refuses the rerun,
-- including batch child and finalizer jobs. Every earlier stage must be
-- succeeded with a cache key and artifact prefix.
CREATE OR REPLACE FUNCTION rerun_import_from_stage(
    _import_id BIGINT,
    _from_stage TEXT DEFAULT 'metadata',
    _handled_stages TEXT[] DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_target import_stages%ROWTYPE;
    v_scheduled JSONB;
BEGIN
    IF import_stage_position(_from_stage) IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'unknown_stage');
    END IF;

    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF EXISTS (
        SELECT 1
          FROM jobs j
         WHERE j.state IN ('pending', 'running')
           AND j.payload->>'importId' = _import_id::text
    ) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_has_active_job');
    END IF;

    SELECT * INTO v_target
      FROM import_stages
     WHERE import_id = _import_id
       AND stage = _from_stage
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'unknown_stage');
    END IF;

    IF EXISTS (
        SELECT 1
          FROM import_stages prev
         WHERE prev.import_id = _import_id
           AND prev.position < v_target.position
           AND (
               prev.state <> 'succeeded'
               OR prev.cache_key IS NULL
               OR prev.artifact_prefix IS NULL
           )
    ) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'previous_stage_incomplete');
    END IF;

    UPDATE import_stages
       SET state = 'pending',
           cache_key = NULL,
           artifact_prefix = NULL,
           result = '{}'::jsonb,
           error = NULL,
           started_at = NULL,
           finished_at = NULL,
           updated_at = now()
     WHERE import_id = _import_id
       AND position >= v_target.position;

    DELETE FROM import_tasks AS task
     USING import_stages AS stage
     WHERE task.stage_id = stage.id
       AND stage.import_id = _import_id
       AND stage.position >= v_target.position;

    IF v_target.position <= 1 THEN
        UPDATE imports
           SET state = 'pending',
               title = NULL,
               title_slug = NULL,
               root_slug = NULL,
               slug_conflict_root_nanoid = NULL,
               slug_confirmed_at = NULL,
               authors_confirmation_required = FALSE,
               pause_at_stage = CASE
                   WHEN pause_at_stage IS NOT NULL
                    AND import_stage_position(pause_at_stage) >= v_target.position
                   THEN pause_at_stage
                   ELSE NULL
               END,
               pause_now_requested_at = NULL,
               last_error = NULL,
               requested_at = now(),
               finished_at = NULL
         WHERE id = _import_id
         RETURNING * INTO v_import;
    ELSE
        UPDATE imports
           SET state = 'pending',
               pause_at_stage = CASE
                   WHEN pause_at_stage IS NOT NULL
                    AND import_stage_position(pause_at_stage) >= v_target.position
                   THEN pause_at_stage
                   ELSE NULL
               END,
               pause_now_requested_at = NULL,
               last_error = NULL,
               requested_at = now(),
               finished_at = NULL
         WHERE id = _import_id
         RETURNING * INTO v_import;
    END IF;

    v_scheduled := schedule_next_import_stage(_import_id, 0::smallint, _handled_stages);

    RETURN v_scheduled || jsonb_build_object('from_stage', _from_stage);
END;
$$;

COMMENT ON FUNCTION rerun_import_from_stage(BIGINT, TEXT, TEXT[])
    IS 'Resets the target stage and later stages to pending, clears cache_key, artifact_prefix, result and errors, deletes import_tasks of the reset stages, sets requested_at to now and enqueues the next handled stage from position 0. Keeps batch_id as the previous batch reference. Clears metadata fields when rerunning from metadata; keeps cost_entries and cached artifacts. Refuses imports with any active job whose payload carries the importId, stages whose earlier stage is not succeeded with a cache key and artifact prefix, and unknown imports or stages. Returns JSONB {ok, reason} or the schedule summary with from_stage.';

-- Removes the test limits of an import and reruns it from the first stage that a limit
-- changed. An earlier stage that is not usable moves the start back to that stage.
CREATE OR REPLACE FUNCTION remove_import_test_limits(
    _import_id BIGINT,
    _handled_stages TEXT[] DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_import imports%ROWTYPE;
    v_from_stage TEXT;
    v_rerun JSONB;
BEGIN
    SELECT * INTO v_import FROM imports WHERE id = _import_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.max_documents IS NULL AND v_import.max_chunks_per_document IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_partial');
    END IF;

    SELECT stage INTO v_from_stage
      FROM import_stages
     WHERE import_id = _import_id
       AND (
           stage = CASE WHEN v_import.max_documents IS NULL THEN 'chunks' ELSE 'markdown' END
           OR state <> 'succeeded'
           OR cache_key IS NULL
           OR artifact_prefix IS NULL
       )
     ORDER BY position
     LIMIT 1;

    v_rerun := rerun_import_from_stage(_import_id, v_from_stage, _handled_stages);

    IF (v_rerun->>'ok')::boolean IS TRUE THEN
        UPDATE imports
           SET max_documents = NULL,
               max_chunks_per_document = NULL
         WHERE id = _import_id;
    END IF;

    RETURN v_rerun;
END;
$$;

COMMENT ON FUNCTION remove_import_test_limits(BIGINT, TEXT[])
    IS 'Removes max_documents and max_chunks_per_document from an import and calls rerun_import_from_stage in the same transaction. Starts from markdown when max_documents was set, otherwise from chunks, or from an earlier stage that is not succeeded with a cache key and artifact prefix. Refuses an unknown import and an import without limits (import_not_partial). A refused rerun keeps the limits. Returns the JSONB result of rerun_import_from_stage.';



-- Starts or restarts one import subtask. The stage and zero-based position
-- identify the task across retries, so a rerun of the same unit updates the
-- existing row instead of creating a duplicate.
CREATE OR REPLACE FUNCTION begin_import_task(
    _stage_id BIGINT,
    _position INTEGER,
    _title TEXT,
    _cache_key TEXT DEFAULT NULL,
    _parent_task_id BIGINT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_task import_tasks%ROWTYPE;
BEGIN
    IF _position IS NULL OR _position < 0 THEN
        RAISE EXCEPTION 'Import task position must be >= 0';
    END IF;

    IF _title IS NULL OR btrim(_title) = '' THEN
        RAISE EXCEPTION 'Import task title must not be empty';
    END IF;

    INSERT INTO import_tasks (
        stage_id,
        parent_task_id,
        position,
        title,
        state,
        cache_key,
        started_at
    )
    VALUES (
        _stage_id,
        _parent_task_id,
        _position,
        btrim(_title),
        'running',
        _cache_key,
        now()
    )
    ON CONFLICT (stage_id, position) DO UPDATE
       SET parent_task_id = COALESCE(EXCLUDED.parent_task_id, import_tasks.parent_task_id),
           title = EXCLUDED.title,
           state = 'running',
           cache_key = COALESCE(EXCLUDED.cache_key, import_tasks.cache_key),
           error = NULL,
           started_at = now(),
           finished_at = NULL,
           updated_at = now()
    RETURNING * INTO v_task;

    RETURN jsonb_build_object(
        'id', v_task.id::text,
        'stage_id', v_task.stage_id::text,
        'parent_task_id', v_task.parent_task_id::text,
        'position', v_task.position,
        'title', v_task.title,
        'state', v_task.state,
        'cache_key', v_task.cache_key,
        'result', v_task.result,
        'error', v_task.error,
        'started_at', to_char(v_task.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'finished_at', NULL
    );
END;
$$;

COMMENT ON FUNCTION begin_import_task(BIGINT, INTEGER, TEXT, TEXT, BIGINT)
    IS 'Creates or restarts the import_tasks row for one stage position, sets it running and clears its previous error and finish time. Returns the task as JSONB with integer ids as text.';

-- Marks one import subtask succeeded, failed or skipped. A cache hit may call
-- this directly without begin_import_task.
CREATE OR REPLACE FUNCTION finish_import_task(
    _stage_id BIGINT,
    _position INTEGER,
    _title TEXT,
    _cache_key TEXT DEFAULT NULL,
    _state TEXT DEFAULT 'succeeded',
    _result JSONB DEFAULT '{}'::jsonb,
    _error TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_task import_tasks%ROWTYPE;
    v_now TIMESTAMPTZ := now();
BEGIN
    IF _position IS NULL OR _position < 0 THEN
        RAISE EXCEPTION 'Import task position must be >= 0';
    END IF;

    IF _title IS NULL OR btrim(_title) = '' THEN
        RAISE EXCEPTION 'Import task title must not be empty';
    END IF;

    IF _state NOT IN ('succeeded', 'failed', 'skipped') THEN
        RAISE EXCEPTION 'Import task final state must be succeeded, failed or skipped, got: %', _state;
    END IF;

    INSERT INTO import_tasks (
        stage_id,
        position,
        title,
        state,
        cache_key,
        result,
        error,
        started_at,
        finished_at
    )
    VALUES (
        _stage_id,
        _position,
        btrim(_title),
        _state,
        _cache_key,
        COALESCE(_result, '{}'::jsonb),
        CASE WHEN _state = 'failed' THEN left(COALESCE(_error, ''), 2000) ELSE NULL END,
        v_now,
        v_now
    )
    ON CONFLICT (stage_id, position) DO UPDATE
       SET title = EXCLUDED.title,
           state = EXCLUDED.state,
           cache_key = COALESCE(EXCLUDED.cache_key, import_tasks.cache_key),
           result = EXCLUDED.result,
           error = EXCLUDED.error,
           started_at = COALESCE(import_tasks.started_at, v_now),
           finished_at = v_now,
           updated_at = v_now
    RETURNING * INTO v_task;

    RETURN jsonb_build_object(
        'id', v_task.id::text,
        'stage_id', v_task.stage_id::text,
        'parent_task_id', v_task.parent_task_id::text,
        'position', v_task.position,
        'title', v_task.title,
        'state', v_task.state,
        'cache_key', v_task.cache_key,
        'result', v_task.result,
        'error', v_task.error,
        'started_at', to_char(v_task.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'finished_at', to_char(v_task.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    );
END;
$$;

COMMENT ON FUNCTION finish_import_task(BIGINT, INTEGER, TEXT, TEXT, TEXT, JSONB, TEXT)
    IS 'Creates or finishes the import_tasks row for one stage position with state succeeded, failed or skipped. A failed task keeps the error truncated to 2000 characters. Returns the task as JSONB with ISO 8601 UTC dates.';

-- Plans all tasks of one stage in one statement. Tasks are inserted in the
-- order of the JSON array, so a parent_position can reference a parent inserted
-- earlier in the same call. A task already succeeded keeps its state and
-- result when the planner sends it again as pending, which makes a resumed
-- stage keep completed work.
CREATE OR REPLACE FUNCTION plan_import_tasks(
    _stage_id BIGINT,
    _tasks JSONB
) RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_item RECORD;
    v_state TEXT;
    v_result JSONB;
    v_parent_id BIGINT;
    v_task import_tasks%ROWTYPE;
    v_count INTEGER := 0;
    v_force_pending BOOLEAN;
BEGIN
    IF _tasks IS NULL OR jsonb_typeof(_tasks) <> 'array' THEN
        RAISE EXCEPTION 'Import tasks must be a JSON array';
    END IF;

    FOR v_item IN SELECT value AS task FROM jsonb_array_elements(_tasks) LOOP
        IF jsonb_typeof(v_item.task) <> 'object' THEN
            RAISE EXCEPTION 'Each import task must be a JSON object';
        END IF;

        v_state := COALESCE(v_item.task->>'state', 'pending');

        IF v_state NOT IN ('pending', 'succeeded', 'failed', 'skipped') THEN
            RAISE EXCEPTION 'Import task planned state must be pending, succeeded, failed or skipped, got: %', v_state;
        END IF;

        v_result := COALESCE(v_item.task->'result', '{}'::jsonb);
        v_force_pending := COALESCE((v_item.task->>'force_pending')::boolean, false);

        IF v_item.task ? 'parent_position' AND v_item.task->>'parent_position' IS NOT NULL THEN
            SELECT id INTO v_parent_id
              FROM import_tasks
             WHERE stage_id = _stage_id
               AND position = (v_item.task->>'parent_position')::int;

            IF v_parent_id IS NULL THEN
                RAISE EXCEPTION 'Import task parent position % is not planned yet', v_item.task->>'parent_position';
            END IF;
        ELSE
            v_parent_id := NULL;
        END IF;

        INSERT INTO import_tasks (
            stage_id,
            parent_task_id,
            position,
            title,
            state,
            cache_key,
            result,
            started_at,
            finished_at
        )
        VALUES (
            _stage_id,
            v_parent_id,
            (v_item.task->>'position')::int,
            btrim(v_item.task->>'title'),
            v_state,
            v_item.task->>'cache_key',
            CASE WHEN v_state = 'succeeded' THEN v_result ELSE '{}'::jsonb END,
            CASE WHEN v_state = 'succeeded' THEN now() ELSE NULL END,
            CASE WHEN v_state IN ('succeeded', 'failed', 'skipped') THEN now() ELSE NULL END
        )
        ON CONFLICT (stage_id, position) DO UPDATE
           SET parent_task_id = COALESCE(EXCLUDED.parent_task_id, import_tasks.parent_task_id),
               title = EXCLUDED.title,
               cache_key = COALESCE(EXCLUDED.cache_key, import_tasks.cache_key),
               state = CASE
                   WHEN import_tasks.state = 'succeeded'
                    AND EXCLUDED.state <> 'succeeded'
                    AND NOT v_force_pending THEN import_tasks.state
                   ELSE EXCLUDED.state
               END,
               result = CASE
                   WHEN import_tasks.state = 'succeeded'
                    AND EXCLUDED.state <> 'succeeded'
                    AND NOT v_force_pending THEN import_tasks.result
                   ELSE EXCLUDED.result
               END,
               error = NULL,
               started_at = CASE
                   WHEN import_tasks.state = 'succeeded'
                    AND EXCLUDED.state <> 'succeeded'
                    AND NOT v_force_pending THEN import_tasks.started_at
                   WHEN EXCLUDED.state = 'succeeded' THEN now()
                   ELSE NULL
               END,
               finished_at = CASE
                   WHEN import_tasks.state = 'succeeded'
                    AND EXCLUDED.state <> 'succeeded'
                    AND NOT v_force_pending THEN import_tasks.finished_at
                   WHEN EXCLUDED.state IN ('succeeded', 'failed', 'skipped') THEN now()
                   ELSE NULL
               END,
               updated_at = now()
        RETURNING * INTO v_task;

        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END;
$$;

COMMENT ON FUNCTION plan_import_tasks(BIGINT, JSONB)
    IS 'Inserts or updates the planned import_tasks rows of one stage from an ordered JSON array of {position, title, cache_key, state, result, parent_position, force_pending}. Preserves an already succeeded task when the plan sends it as pending unless force_pending is true. Returns the number of planned tasks.';

-- Marks one import task paused without failing it, for a pause now request or a
-- pause during a running batch child. Leaves succeeded and failed rows intact.
CREATE OR REPLACE FUNCTION pause_import_task(
    _stage_id BIGINT,
    _position INTEGER
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_task import_tasks%ROWTYPE;
    v_changed BOOLEAN := false;
BEGIN
    UPDATE import_tasks
       SET state = 'paused',
           error = NULL,
           finished_at = NULL,
           updated_at = now()
     WHERE stage_id = _stage_id
       AND position = _position
       AND state IN ('pending', 'running', 'paused')
    RETURNING * INTO v_task;

    IF FOUND THEN
        v_changed := true;
    ELSE
        SELECT * INTO v_task
          FROM import_tasks
         WHERE stage_id = _stage_id
           AND position = _position;
    END IF;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'task_not_found');
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'id', v_task.id::text,
        'state', v_task.state,
        'changed', v_changed
    );
END;
$$;

COMMENT ON FUNCTION pause_import_task(BIGINT, INTEGER)
    IS 'Marks one pending or running import task paused without failing it, and returns {ok, id, state, changed}. An already succeeded or failed task is returned unchanged.';

-- Creates the batch of one running import stage and records its cache key,
-- artifact prefix and batch_id in the same transaction. The job batch itself
-- stays generic; this wrapper only links it to the stage row.
CREATE OR REPLACE FUNCTION start_import_stage_batch(
    _import_id BIGINT,
    _stage TEXT,
    _batch_key TEXT,
    _cache_key TEXT,
    _artifact_prefix TEXT,
    _job_kind TEXT,
    _job_queue TEXT,
    _jobs JSONB,
    _finalize_kind TEXT,
    _finalize_queue TEXT,
    _finalize_payload JSONB DEFAULT '{}'::jsonb,
    _cancel_pending_on_failure BOOLEAN DEFAULT true
) RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_stage import_stages%ROWTYPE;
    v_batch JSONB;
    v_batch_id BIGINT;
BEGIN
    SELECT * INTO v_stage
      FROM import_stages
     WHERE import_id = _import_id
       AND stage = _stage
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'stage_not_found');
    END IF;

    IF v_stage.state <> 'running' THEN
        RETURN jsonb_build_object(
            'ok', false,
            'reason', 'stage_not_running',
            'state', v_stage.state
        );
    END IF;

    v_batch := enqueue_job_batch(
        _batch_key,
        _job_kind,
        _job_queue,
        _jobs,
        _finalize_kind,
        _finalize_queue,
        _finalize_payload,
        _cancel_pending_on_failure
    );
    v_batch_id := (v_batch->>'id')::bigint;

    UPDATE import_stages
       SET cache_key = _cache_key,
           artifact_prefix = _artifact_prefix,
           batch_id = v_batch_id,
           updated_at = now()
     WHERE id = v_stage.id
     RETURNING * INTO v_stage;

    RETURN jsonb_build_object(
        'ok', true,
        'batch', v_batch,
        'stage', jsonb_build_object(
            'id', v_stage.id::text,
            'cache_key', v_stage.cache_key,
            'artifact_prefix', v_stage.artifact_prefix,
            'batch_id', v_stage.batch_id::text
        )
    );
END;
$$;

COMMENT ON FUNCTION start_import_stage_batch(BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, JSONB, BOOLEAN)
    IS 'Locks one running import stage, creates its job batch and child jobs through enqueue_job_batch, and stores cache_key, artifact_prefix and batch_id on the stage in the same transaction. Returns {ok, batch, stage} or {ok:false, reason}.';

-- Deletes the subtasks of one stage. Used when a stage is reset for a rerun
-- or when a cache hit replaces a previous partial run.
CREATE OR REPLACE FUNCTION reset_import_stage_tasks(_stage_id BIGINT)
RETURNS INTEGER
LANGUAGE sql
AS $$
    WITH removed AS (
        DELETE FROM import_tasks
        WHERE stage_id = _stage_id
        RETURNING 1
    )
    SELECT count(*)::int FROM removed;
$$;

COMMENT ON FUNCTION reset_import_stage_tasks(BIGINT)
    IS 'Deletes every import_tasks row of one import stage and returns the deleted count. Stage cache artifacts and cost entries stay untouched.';

-- Deletes one imported book tree and its source file rows while keeping the
-- import, its stages, its cache and the cost history. Refuses while an import
-- stage job is active. Returns JSONB {ok:true, ...} or {ok:false, reason}.
CREATE OR REPLACE FUNCTION delete_imported_book(_nanoid TEXT)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_node hierarchical_content_nodes%ROWTYPE;
    v_import imports%ROWTYPE;
    v_node_ids INTEGER[];
    v_deleted_nodes INTEGER := 0;
    v_deleted_chunks INTEGER := 0;
    v_deleted_source_files INTEGER := 0;
    v_now TIMESTAMPTZ := now();
BEGIN
    IF _nanoid IS NULL OR _nanoid !~ '^[0-9a-z]{10}$' THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'invalid_nanoid');
    END IF;

    SELECT * INTO v_node
      FROM hierarchical_content_nodes
     WHERE nanoid = _nanoid
       AND parent_id IS NULL
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'book_not_found');
    END IF;

    SELECT * INTO v_import
      FROM imports
     WHERE root_nanoid = _nanoid
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_not_found');
    END IF;

    IF v_import.root_deleted_at IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'book_already_deleted');
    END IF;

    IF v_import.state = 'running'
       OR EXISTS (
           SELECT 1
             FROM jobs j
            WHERE j.state IN ('pending', 'running')
              AND j.payload->>'importId' = v_import.id::text
       )
       OR EXISTS (
           SELECT 1
             FROM import_stages s
            WHERE s.import_id = v_import.id
              AND s.state = 'running'
       ) THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'import_has_active_job');
    END IF;

    WITH RECURSIVE subtree AS (
        SELECT id
          FROM hierarchical_content_nodes
         WHERE id = v_node.id
        UNION ALL
        SELECT child.id
          FROM hierarchical_content_nodes child
          JOIN subtree parent ON child.parent_id = parent.id
    )
    SELECT COALESCE(array_agg(id), ARRAY[]::int[])
      INTO v_node_ids
      FROM subtree;

    v_deleted_nodes := array_length(v_node_ids, 1);

    SELECT count(*)::int
      INTO v_deleted_chunks
      FROM content_chunks
     WHERE content_node_id = ANY(v_node_ids);

    DELETE FROM content_node_source_files
     WHERE node_slug = v_node.slug;
    GET DIAGNOSTICS v_deleted_source_files = ROW_COUNT;

    DELETE FROM hierarchical_content_nodes
     WHERE id = ANY(v_node_ids);

    UPDATE imports
       SET root_deleted_at = v_now
     WHERE id = v_import.id;

    RETURN jsonb_build_object(
        'ok', true,
        'nanoid', v_node.nanoid,
        'root_slug', v_node.slug,
        'import_id', v_import.id::text,
        'deleted_nodes', COALESCE(v_deleted_nodes, 0),
        'deleted_chunks', v_deleted_chunks,
        'deleted_source_files', v_deleted_source_files,
        'deleted_at', to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    );
END;
$$;

COMMENT ON FUNCTION delete_imported_book(TEXT)
    IS 'Deletes the root content node named by _nanoid and its descendants (chunks and source links via cascade), deletes content_node_source_files rows of the root slug and marks imports.root_deleted_at. Keeps the import, import_stages, import_tasks, cache artifacts and cost entries. Refuses while any import job is active, a stage is running or the import is running. Returns JSONB {ok:true, nanoid, root_slug, import_id, deleted_nodes, deleted_chunks, deleted_source_files, deleted_at} or {ok:false, reason}.';

-- Returns one page of imports as a JSONB document with total and imports,
-- ordered by latest activity first.
CREATE OR REPLACE FUNCTION get_imports_page_data(
    _limit INT DEFAULT 50,
    _offset INT DEFAULT 0
) RETURNS JSONB
LANGUAGE sql STABLE
AS $$
    WITH page AS (
        SELECT
            i.id,
            i.owner_user_id,
            i.source_file_name,
            i.source_content_type,
            i.source_byte_size,
            i.source_sha256,
            i.source_url,
            i.root_nanoid,
            i.title,
            i.title_slug,
            i.root_slug,
            i.state,
            i.pause_at_stage,
            i.max_documents,
            i.max_chunks_per_document,
            i.slug_conflict_root_nanoid,
            i.slug_confirmed_at,
            i.authors_confirmation_required,
            i.root_deleted_at,
            i.last_error,
            i.requested_at,
            i.created_at,
            i.started_at,
            i.finished_at,
            stats.stages_done,
            stats.stages_total,
            GREATEST(i.updated_at, stats.stages_updated_at, task_stats.tasks_updated_at) AS last_activity_at
        FROM imports i
        LEFT JOIN LATERAL (
            SELECT
                count(*) FILTER (WHERE s.state IN ('succeeded', 'skipped'))::int AS stages_done,
                count(*)::int AS stages_total,
                max(s.updated_at) AS stages_updated_at
            FROM import_stages s
            WHERE s.import_id = i.id
        ) stats ON true
        LEFT JOIN LATERAL (
            SELECT max(task.updated_at) AS tasks_updated_at
            FROM import_stages s
            JOIN import_tasks task ON task.stage_id = s.id
            WHERE s.import_id = i.id
        ) task_stats ON true
        ORDER BY last_activity_at DESC, i.id DESC
        LIMIT GREATEST(1, LEAST(COALESCE(_limit, 50), 100))
        OFFSET GREATEST(COALESCE(_offset, 0), 0)
    ),
    total AS (
        SELECT count(*)::int AS count FROM imports
    )
    SELECT jsonb_build_object(
        'total', (SELECT count FROM total),
        'imports', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'id', p.id::text,
                    'owner_user_id', p.owner_user_id,
                    'source_file_name', p.source_file_name,
                    'source_content_type', p.source_content_type,
                    'source_byte_size', p.source_byte_size,
                    'source_sha256', p.source_sha256,
                    'source_url', p.source_url,
                    'authors_confirmation_required', p.authors_confirmation_required,
                    'root_nanoid', p.root_nanoid,
                    'title', p.title,
                    'title_slug', p.title_slug,
                    'root_slug', p.root_slug,
                    'state', p.state,
                    'pause_at_stage', p.pause_at_stage,
                    'max_documents', p.max_documents,
                    'max_chunks_per_document', p.max_chunks_per_document,
                    'slug_conflict_root_nanoid', p.slug_conflict_root_nanoid,
                    'slug_confirmed_at', CASE
                        WHEN p.slug_confirmed_at IS NULL THEN NULL
                        ELSE to_char(p.slug_confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                    END,
                    'root_deleted_at', CASE
                        WHEN p.root_deleted_at IS NULL THEN NULL
                        ELSE to_char(p.root_deleted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                    END,
                    'last_error', p.last_error,
                    'requested_at', to_char(p.requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                    'created_at', to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                    'last_activity_at', to_char(p.last_activity_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                    'started_at', CASE
                        WHEN p.started_at IS NULL THEN NULL
                        ELSE to_char(p.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                    END,
                    'finished_at', CASE
                        WHEN p.finished_at IS NULL THEN NULL
                        ELSE to_char(p.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                    END,
                    'stages_done', p.stages_done,
                    'stages_total', p.stages_total
                )
                ORDER BY p.last_activity_at DESC, p.id DESC
            )
            FROM page p
        ), '[]'::jsonb)
    );
$$;

COMMENT ON FUNCTION get_imports_page_data(INT, INT)
    IS 'Returns one page of imports as a JSONB document: total and imports ordered by latest activity first. last_activity_at is the latest of imports.updated_at, the import stages updated_at and the import tasks updated_at. Each import summary contains integer ids as text, ISO 8601 UTC dates, source metadata (a file or a YouTube URL), root identity, state, options, pause/conflict fields, last_error and stage progress counts. Limit is clamped to 1..100 and offset to >= 0.';

DROP FUNCTION IF EXISTS get_import_task_json(BIGINT);

-- Returns a compact signature of the inputs of get_import_page_data. The live
-- import page compares it across polls and skips the full document when nothing
-- changed. Changes to stages, tasks and cost entries are included through
-- aggregate values, so no trigger writes on those tables are needed.
CREATE OR REPLACE FUNCTION get_import_page_signature(_import_id BIGINT)
RETURNS TEXT
LANGUAGE sql STABLE
AS $$
    SELECT md5(jsonb_build_object(
        'import_updated_at', i.updated_at,
        'stages_count', stages.count,
        'stages_updated_at', stages.max_updated_at,
        'tasks_count', tasks.count,
        'tasks_max_id', tasks.max_id,
        'tasks_updated_at', tasks.max_updated_at,
        'cost_count', costs.count,
        'cost_max_id', costs.max_id,
        'cost_total', costs.total_usd,
        'has_book', EXISTS (
            SELECT 1
            FROM hierarchical_content_nodes n
            WHERE n.nanoid = i.root_nanoid
              AND n.parent_id IS NULL
        ),
        'has_active_job', EXISTS (
            SELECT 1
            FROM jobs j
            WHERE j.state IN ('pending', 'running')
              AND j.payload->>'importId' = i.id::text
        )
    )::text)
    FROM imports i
    CROSS JOIN LATERAL (
        SELECT count(*)::int AS count,
               max(stage.updated_at) AS max_updated_at
          FROM import_stages stage
         WHERE stage.import_id = i.id
    ) stages
    CROSS JOIN LATERAL (
        SELECT count(*)::int AS count,
               max(task.id) AS max_id,
               max(task.updated_at) AS max_updated_at
          FROM import_tasks task
          JOIN import_stages stage ON stage.id = task.stage_id
         WHERE stage.import_id = i.id
    ) tasks
    CROSS JOIN LATERAL (
        SELECT count(*)::int AS count,
               max(cost.id) AS max_id,
               sum(cost.amount_usd)::text AS total_usd
          FROM cost_entries cost
         WHERE cost.import_id = i.id
    ) costs
    WHERE i.id = _import_id;
$$;

COMMENT ON FUNCTION get_import_page_signature(BIGINT)
    IS 'Returns an md5 signature of the inputs of get_import_page_data for one import, or NULL when the import does not exist. Used by the live import page to skip rebuilding the full document when nothing changed.';

-- Returns one import with its stages, two-level task trees, cost lines, total and active job flag.
CREATE OR REPLACE FUNCTION get_import_page_data(_import_id BIGINT)
RETURNS JSONB
LANGUAGE sql STABLE
AS $$
    SELECT jsonb_build_object(
        'import', jsonb_build_object(
            'id', i.id::text,
            'owner_user_id', i.owner_user_id,
            'source_file_name', i.source_file_name,
            'source_content_type', i.source_content_type,
            'source_byte_size', i.source_byte_size,
            'source_sha256', i.source_sha256,
            'source_object_key', i.source_object_key,
            'source_url', i.source_url,
            'authors_confirmation_required', i.authors_confirmation_required,
            'confirmed_authors', i.confirmed_authors,
            'speaker_attribution', i.speaker_attribution,
            'root_nanoid', i.root_nanoid,
            'title', i.title,
            'title_slug', i.title_slug,
            'root_slug', i.root_slug,
            'state', i.state,
            'pause_at_stage', i.pause_at_stage,
            'pause_now_requested_at', CASE
                WHEN i.pause_now_requested_at IS NULL THEN NULL
                ELSE to_char(i.pause_now_requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            END,
            'max_documents', i.max_documents,
            'max_chunks_per_document', i.max_chunks_per_document,
            'slug_conflict_root_nanoid', i.slug_conflict_root_nanoid,
            'slug_confirmed_at', CASE
                WHEN i.slug_confirmed_at IS NULL THEN NULL
                ELSE to_char(i.slug_confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            END,
            'root_deleted_at', CASE
                WHEN i.root_deleted_at IS NULL THEN NULL
                ELSE to_char(i.root_deleted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            END,
            'last_error', i.last_error,
            'requested_at', to_char(i.requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'created_at', to_char(i.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'started_at', CASE
                WHEN i.started_at IS NULL THEN NULL
                ELSE to_char(i.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            END,
            'finished_at', CASE
                WHEN i.finished_at IS NULL THEN NULL
                ELSE to_char(i.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            END
        ),
        'stages', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'id', s.id::text,
                    'stage', s.stage,
                    'position', s.position,
                    'state', s.state,
                    'cache_key', s.cache_key,
                    'artifact_prefix', s.artifact_prefix,
                    'result', s.result,
                    'progress', s.progress,
                    'tasks', COALESCE((
                        SELECT jsonb_agg(
                            jsonb_build_object(
                                'id', task.id::text,
                                'parent_task_id', task.parent_task_id::text,
                                'position', task.position,
                                'title', task.title,
                                'state', task.state,
                                'cache_key', task.cache_key,
                                'result', task.result,
                                'error', task.error,
                                'started_at', CASE
                                    WHEN task.started_at IS NULL THEN NULL
                                    ELSE to_char(task.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                                END,
                                'finished_at', CASE
                                    WHEN task.finished_at IS NULL THEN NULL
                                    ELSE to_char(task.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                                END,
                                'created_at', to_char(task.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                                'updated_at', to_char(task.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                                'children', COALESCE((
                                    SELECT jsonb_agg(
                                        jsonb_build_object(
                                            'id', child.id::text,
                                            'parent_task_id', child.parent_task_id::text,
                                            'position', child.position,
                                            'title', child.title,
                                            'state', child.state,
                                            'cache_key', child.cache_key,
                                            'result', child.result,
                                            'error', child.error,
                                            'started_at', CASE
                                                WHEN child.started_at IS NULL THEN NULL
                                                ELSE to_char(child.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                                            END,
                                            'finished_at', CASE
                                                WHEN child.finished_at IS NULL THEN NULL
                                                ELSE to_char(child.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                                            END,
                                            'created_at', to_char(child.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                                            'updated_at', to_char(child.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                                        )
                                        ORDER BY child.position
                                    )
                                    FROM import_tasks child
                                    WHERE child.parent_task_id = task.id
                                ), '[]'::jsonb)
                            )
                            ORDER BY task.position
                        )
                        FROM import_tasks task
                        WHERE task.stage_id = s.id
                          AND task.parent_task_id IS NULL
                    ), '[]'::jsonb),
                    'error', s.error,
                    'started_at', CASE
                        WHEN s.started_at IS NULL THEN NULL
                        ELSE to_char(s.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                    END,
                    'finished_at', CASE
                        WHEN s.finished_at IS NULL THEN NULL
                        ELSE to_char(s.finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                    END,
                    'created_at', to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                    'updated_at', to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                )
                ORDER BY s.position
            )
            FROM import_stages s
            WHERE s.import_id = i.id
        ), '[]'::jsonb),
        'cost', jsonb_build_object(
            'total_usd', COALESCE((
                SELECT sum(c.amount_usd)
                FROM cost_entries c
                WHERE c.import_id = i.id
            ), 0)::float8,
            'entries', (
                SELECT count(*)::int
                FROM cost_entries c
                WHERE c.import_id = i.id
            ),
            'has_unknown_amount', EXISTS (
                SELECT 1
                FROM cost_entries c
                WHERE c.import_id = i.id
                  AND c.amount_usd IS NULL
            ),
            'lines', COALESCE((
                SELECT jsonb_agg(line_data ORDER BY line_created_at DESC, line_id DESC)
                  FROM (
                      SELECT c.id AS line_id,
                             c.created_at AS line_created_at,
                             jsonb_build_object(
                                 'id', c.id::text,
                                 'stage', cs.stage,
                                 'provider', c.provider,
                                 'model', c.model,
                                 'input_tokens', c.input_tokens,
                                 'output_tokens', c.output_tokens,
                                 'cached_input_tokens', c.cached_input_tokens,
                                 'audio_seconds', c.audio_seconds::float8,
                                 'billing_basis', c.billing_basis,
                                 'amount_usd', c.amount_usd,
                                 'created_at', to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                             ) AS line_data
                        FROM cost_entries c
                        LEFT JOIN import_stages cs ON cs.id = c.stage_id
                       WHERE c.import_id = i.id
                  ) lines
            ), '[]'::jsonb)
        ),
        'has_book', EXISTS (
            SELECT 1
            FROM hierarchical_content_nodes n
            WHERE n.nanoid = i.root_nanoid
              AND n.parent_id IS NULL
        ),
        'has_active_job', EXISTS (
            SELECT 1
            FROM jobs j
            WHERE j.state IN ('pending', 'running')
              AND j.payload->>'importId' = i.id::text
        )
    )
    FROM imports i
    WHERE i.id = _import_id;
$$;

COMMENT ON FUNCTION get_import_page_data(BIGINT)
    IS 'Returns one import as a JSONB document with import fields, stages ordered by position with two-level import_tasks trees, cost totals and cost lines from cost_entries, has_book for the root content node and has_active_job. Bigint ids are text and dates are ISO 8601 UTC. Returns NULL when the import does not exist.';

-- One JSONB document for /admin/costs/ with all-time totals, breakdowns and
-- one page of detailed lines. Amounts stay NULL when a provider call had no
-- configured price; totals add known amounts only and count unknown entries.
CREATE OR REPLACE FUNCTION get_costs_page_data(
    _limit integer DEFAULT 50,
    _offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
    WITH bounds AS (
        SELECT
            GREATEST(1, LEAST(COALESCE(_limit, 50), 100)) AS limit_rows,
            GREATEST(COALESCE(_offset, 0), 0) AS offset_rows
    ),
    totals AS (
        SELECT
            COALESCE(sum(amount_usd), 0)::float8 AS total_amount_usd,
            count(*)::int AS entries,
            count(*) FILTER (WHERE amount_usd IS NULL)::int AS unknown_entries
        FROM cost_entries
    ),
    daily_groups AS (
        SELECT
            (created_at AT TIME ZONE 'Europe/Paris')::date AS day,
            COALESCE(sum(amount_usd), 0)::float8 AS total_amount_usd,
            count(*)::int AS entries,
            count(*) FILTER (WHERE amount_usd IS NULL)::int AS unknown_entries
        FROM cost_entries
        GROUP BY (created_at AT TIME ZONE 'Europe/Paris')::date
    ),
    daily_json AS (
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'day', to_char(d.day, 'YYYY-MM-DD'),
                    'amount_usd', d.total_amount_usd,
                    'entries', d.entries,
                    'unknown_entries', d.unknown_entries
                )
                ORDER BY d.day
            ),
            '[]'::jsonb
        ) AS data
        FROM daily_groups d
    ),
    model_groups AS (
        SELECT
            provider,
            model,
            billing_basis,
            COALESCE(sum(amount_usd), 0)::float8 AS total_amount_usd,
            count(*)::int AS entries,
            count(*) FILTER (WHERE amount_usd IS NULL)::int AS unknown_entries,
            COALESCE(sum(input_tokens), 0)::bigint AS input_tokens,
            COALESCE(sum(output_tokens), 0)::bigint AS output_tokens,
            COALESCE(sum(cached_input_tokens), 0)::bigint AS cached_input_tokens,
            COALESCE(sum(audio_seconds), 0)::float8 AS audio_seconds
        FROM cost_entries
        GROUP BY provider, model, billing_basis
    ),
    models_json AS (
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'provider', m.provider,
                    'model', m.model,
                    'billing_basis', m.billing_basis,
                    'amount_usd', m.total_amount_usd,
                    'entries', m.entries,
                    'unknown_entries', m.unknown_entries,
                    'input_tokens', m.input_tokens,
                    'output_tokens', m.output_tokens,
                    'cached_input_tokens', m.cached_input_tokens,
                    'audio_seconds', m.audio_seconds
                )
                ORDER BY m.total_amount_usd DESC, m.provider, m.model, m.billing_basis
            ),
            '[]'::jsonb
        ) AS data
        FROM model_groups m
    ),
    import_groups AS (
        SELECT
            c.import_id,
            i.title,
            i.root_slug,
            COALESCE(sum(c.amount_usd), 0)::float8 AS total_amount_usd,
            count(*)::int AS entries,
            count(*) FILTER (WHERE c.amount_usd IS NULL)::int AS unknown_entries
        FROM cost_entries c
        LEFT JOIN imports i ON i.id = c.import_id
        GROUP BY c.import_id, i.title, i.root_slug
    ),
    imports_json AS (
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'import_id', CASE
                        WHEN g.import_id IS NULL THEN NULL
                        ELSE g.import_id::text
                    END,
                    'title', g.title,
                    'root_slug', g.root_slug,
                    'amount_usd', g.total_amount_usd,
                    'entries', g.entries,
                    'unknown_entries', g.unknown_entries
                )
                ORDER BY g.total_amount_usd DESC, g.import_id NULLS LAST
            ),
            '[]'::jsonb
        ) AS data
        FROM import_groups g
    ),
    user_groups AS (
        SELECT
            c.user_id,
            u.email,
            u.display_name,
            COALESCE(sum(c.amount_usd), 0)::float8 AS total_amount_usd,
            count(*)::int AS entries,
            count(*) FILTER (WHERE c.amount_usd IS NULL)::int AS unknown_entries
        FROM cost_entries c
        LEFT JOIN users u ON u.id = c.user_id
        GROUP BY c.user_id, u.email, u.display_name
    ),
    users_json AS (
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'user_id', g.user_id,
                    'email', g.email,
                    'display_name', g.display_name,
                    'amount_usd', g.total_amount_usd,
                    'entries', g.entries,
                    'unknown_entries', g.unknown_entries
                )
                ORDER BY g.total_amount_usd DESC, g.user_id NULLS LAST
            ),
            '[]'::jsonb
        ) AS data
        FROM user_groups g
    ),
    lines_total AS (
        SELECT count(*)::int AS total
        FROM cost_entries
    ),
    line_page AS (
        SELECT
            c.id,
            c.created_at,
            c.user_id,
            u.email,
            u.display_name,
            c.import_id,
            i.title AS import_title,
            i.root_slug,
            cs.stage,
            c.origin,
            c.operation,
            c.provider,
            c.model,
            c.billing_basis,
            c.input_tokens,
            c.output_tokens,
            c.cached_input_tokens,
            c.audio_seconds::float8 AS audio_seconds,
            c.amount_usd
        FROM cost_entries c
        LEFT JOIN users u ON u.id = c.user_id
        LEFT JOIN imports i ON i.id = c.import_id
        LEFT JOIN import_stages cs ON cs.id = c.stage_id
        ORDER BY c.created_at DESC, c.id DESC
        LIMIT (SELECT limit_rows FROM bounds)
        OFFSET (SELECT offset_rows FROM bounds)
    ),
    lines_json AS (
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id', l.id::text,
                    'created_at', to_char(l.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                    'user_id', l.user_id,
                    'email', l.email,
                    'display_name', l.display_name,
                    'import_id', CASE
                        WHEN l.import_id IS NULL THEN NULL
                        ELSE l.import_id::text
                    END,
                    'import_title', l.import_title,
                    'root_slug', l.root_slug,
                    'stage', l.stage,
                    'origin', l.origin,
                    'operation', l.operation,
                    'provider', l.provider,
                    'model', l.model,
                    'billing_basis', l.billing_basis,
                    'input_tokens', l.input_tokens,
                    'output_tokens', l.output_tokens,
                    'cached_input_tokens', l.cached_input_tokens,
                    'audio_seconds', l.audio_seconds,
                    'amount_usd', l.amount_usd
                )
                ORDER BY l.created_at DESC, l.id DESC
            ),
            '[]'::jsonb
        ) AS data
        FROM line_page l
    )
    SELECT jsonb_build_object(
        'totals', (
            SELECT jsonb_build_object(
                'amount_usd', t.total_amount_usd,
                'entries', t.entries,
                'unknown_entries', t.unknown_entries
            )
            FROM totals t
        ),
        'daily', (SELECT data FROM daily_json),
        'models', (SELECT data FROM models_json),
        'imports', (SELECT data FROM imports_json),
        'users', (SELECT data FROM users_json),
        'lines', (SELECT data FROM lines_json),
        'lines_total', (SELECT total FROM lines_total)
    );
$$;

COMMENT ON FUNCTION get_costs_page_data(integer, integer)
    IS 'Returns one JSONB document for /admin/costs/: all-time cost totals from cost_entries, daily totals grouped in Europe/Paris, totals by provider/model/billing_basis, by import and by user, plus one page of detailed lines ordered newest first. Known amounts are summed and unknown amounts are counted separately. _limit is clamped to 1..100 and _offset to >= 0. Bigint ids are text and dates are ISO 8601 UTC.';


