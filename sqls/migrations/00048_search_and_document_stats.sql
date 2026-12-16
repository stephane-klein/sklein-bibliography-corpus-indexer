-- Anonymous counters for manual search and document use on /stats.
-- No user identifier, no IP address and no search text is stored.

CREATE TABLE documents_search_events (
    id             BIGINT                   GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    mode           TEXT                     NOT NULL,
    filter_authors BOOLEAN                  NOT NULL DEFAULT false,
    filter_title   BOOLEAN                  NOT NULL DEFAULT false,
    filter_kind    BOOLEAN                  NOT NULL DEFAULT false,
    content_scope  TEXT                     NOT NULL DEFAULT 'sources',
    result_count   INTEGER                  NOT NULL,
    duration_ms    INTEGER                  NOT NULL,

    CONSTRAINT documents_search_events_mode_check
        CHECK (mode IN ('keywords', 'semantic', 'filters')),
    CONSTRAINT documents_search_events_content_scope_check
        CHECK (content_scope IN ('all', 'sources', 'derivatives')),
    CONSTRAINT documents_search_events_result_count_check
        CHECK (result_count >= 0),
    CONSTRAINT documents_search_events_duration_ms_check
        CHECK (duration_ms >= 0)
);

CREATE INDEX idx_documents_search_events_created_at
    ON documents_search_events (created_at DESC);

COMMENT ON TABLE documents_search_events IS
    'Anonymous counter rows for manual searches on /documents. One row records the search mode, the active filters, the result count and the server duration. No user identifier, no IP address and no search text is stored.';

COMMENT ON COLUMN documents_search_events.mode IS
    'keywords: full-text query; semantic: query with the semantic mode enabled; filters: filter-only search without a query.';

COMMENT ON COLUMN documents_search_events.content_scope IS
    'Content scope selected on the page: all, sources or derivatives.';

CREATE TABLE document_access_daily_stats (
    node_slug    TEXT    NOT NULL,
    day          DATE    NOT NULL,
    channel      TEXT    NOT NULL,
    access_count INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (node_slug, day, channel),

    CONSTRAINT document_access_daily_stats_channel_check
        CHECK (channel IN ('page', 'markdown', 'source_file', 'opds')),
    CONSTRAINT document_access_daily_stats_access_count_check
        CHECK (access_count > 0)
);

CREATE INDEX idx_document_access_daily_stats_day
    ON document_access_daily_stats (day);

COMMENT ON TABLE document_access_daily_stats IS
    'Anonymous daily document access counters, one row per document node_slug, Europe/Paris day and channel. node_slug is the stable slug of hierarchical_content_nodes; there is no foreign key because the corpus table is unlogged. No user identifier is stored.';

COMMENT ON COLUMN document_access_daily_stats.node_slug IS
    'Slug of the accessed content node in hierarchical_content_nodes. The slug stays stable across a corpus re-import.';

COMMENT ON COLUMN document_access_daily_stats.channel IS
    'page: document page view; markdown: Markdown export; source_file: EPUB or PDF source file download; opds: OPDS download.';

CREATE TABLE document_reading_daily_stats (
    node_slug        TEXT    NOT NULL,
    day              DATE    NOT NULL,
    read_seconds     INTEGER NOT NULL DEFAULT 0,
    reading_sessions INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (node_slug, day),

    CONSTRAINT document_reading_daily_stats_read_seconds_check
        CHECK (read_seconds >= 0),
    CONSTRAINT document_reading_daily_stats_reading_sessions_check
        CHECK (reading_sessions >= 0)
);

CREATE INDEX idx_document_reading_daily_stats_day
    ON document_reading_daily_stats (day);

COMMENT ON TABLE document_reading_daily_stats IS
    'Anonymous daily reading time counters per document node_slug and Europe/Paris day. The browser timer counts only visible-tab time and stops after 5 minutes without interaction. No user identifier is stored.';

COMMENT ON COLUMN document_reading_daily_stats.node_slug IS
    'Slug of the read content node in hierarchical_content_nodes. There is no foreign key because the corpus table is unlogged.';

COMMENT ON COLUMN document_reading_daily_stats.read_seconds IS
    'Total visible reading seconds reported by the browser for this document and day.';

COMMENT ON COLUMN document_reading_daily_stats.reading_sessions IS
    'Number of reading timer reports recorded for this document and day.';
