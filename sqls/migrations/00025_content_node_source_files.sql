-- EPUB/PDF source files stored in object storage.
--
-- The table is permanent (logged) on purpose:
--   - PostgreSQL refuses a permanent table that references the unlogged
--     hierarchical_content_nodes table, so there is no foreign key;
--   - the link between a book and its objects must survive a crash, because the
--     objects are not rebuilt from contents/ once the binaries leave the corpus
--     repository.
-- node_slug is the stable root slug of the book. A re-import recreates the same
-- slug. The table accepts several formats per book (for example EPUB and PDF).
CREATE TABLE content_node_source_files (
    id           BIGSERIAL PRIMARY KEY,
    node_slug    TEXT NOT NULL CHECK (length(node_slug) > 0),
    object_key   TEXT NOT NULL UNIQUE CHECK (length(object_key) > 0),
    file_name    TEXT NOT NULL CHECK (length(file_name) > 0),
    content_type TEXT NOT NULL CHECK (content_type IN ('application/epub+zip', 'application/pdf')),
    byte_size    BIGINT NOT NULL CHECK (byte_size >= 0),
    sha256       TEXT NOT NULL CHECK (sha256 ~ '^sha256:[0-9a-f]{64}$'),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (node_slug, file_name)
);

COMMENT ON TABLE content_node_source_files
    IS 'EPUB/PDF source files stored in object storage; one row per file of a root book node.';
COMMENT ON COLUMN content_node_source_files.node_slug
    IS 'Slug of the root book node; no foreign key because hierarchical_content_nodes is unlogged.';
COMMENT ON COLUMN content_node_source_files.object_key
    IS 'Key of the object in the S3 bucket, under books/<slug>/<file_name>.';
COMMENT ON COLUMN content_node_source_files.sha256
    IS 'SHA-256 of the file, in sha256:<hex> format.';
