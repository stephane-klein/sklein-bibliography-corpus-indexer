-- Derived content nodes and their sources.
--
-- A derived node is a normal content node: it has a title, a language, a body
-- and optionally a Markdown file. derivative_kind and derivative_variant
-- describe what it is. NULL derivative_kind means a source document or book.
--
-- The link table holds one row per source. A derivative can have one source
-- (a summary) or several (a synthesis, a comparison). role says how a source
-- participates; position orders the sources.
--
-- A node with derivative_kind IS NOT NULL should have at least one row in
-- content_node_sources, and a node with derivative_kind IS NULL should have
-- none. The sync endpoint and the CLI enforce this invariant. A database
-- trigger would be needed to enforce it for every writer.
ALTER TABLE hierarchical_content_nodes
    ADD COLUMN derivative_kind TEXT,
    ADD COLUMN derivative_variant TEXT,
    ADD CONSTRAINT hierarchical_content_nodes_derivative_kind_check CHECK (
        derivative_kind IS NULL
        OR derivative_kind IN (
            'summary',
            'synthesis',
            'analysis',
            'comparison',
            'translation',
            'extraction',
            'compilation',
            'collation'
        )
    ),
    ADD CONSTRAINT hierarchical_content_nodes_derivative_variant_check CHECK (
        derivative_variant IS NULL
        OR (derivative_kind IS NOT NULL AND length(derivative_variant) > 0)
    );

-- A derived node can have a body without a Markdown file. The old constraint
-- required an empty body for every node without a file.
ALTER TABLE hierarchical_content_nodes
    DROP CONSTRAINT hierarchical_content_nodes_container_empty_content,
    ADD CONSTRAINT hierarchical_content_nodes_container_empty_content CHECK (
        markdown_source_file IS NOT NULL
        OR content = ''
        OR derivative_kind IS NOT NULL
    );

CREATE UNLOGGED TABLE content_node_sources (
    node_id                INTEGER NOT NULL
        REFERENCES hierarchical_content_nodes(id) ON DELETE CASCADE,
    source_content_node_id INTEGER NOT NULL
        REFERENCES hierarchical_content_nodes(id) ON DELETE CASCADE,
    role                   TEXT NOT NULL DEFAULT 'primary'
        CHECK (role IN ('primary', 'secondary', 'compared')),
    position               INTEGER NOT NULL DEFAULT 0
        CHECK (position >= 0),
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (node_id, source_content_node_id),
    CONSTRAINT content_node_sources_no_self_reference
        CHECK (node_id <> source_content_node_id),
    CONSTRAINT content_node_sources_unique_position
        UNIQUE (node_id, position)
);

CREATE INDEX idx_content_node_sources_source
    ON content_node_sources (source_content_node_id);

COMMENT ON TABLE content_node_sources
    IS 'Sources of a derived content node; one row per source.';
COMMENT ON COLUMN content_node_sources.node_id
    IS 'The derived content node.';
COMMENT ON COLUMN content_node_sources.source_content_node_id
    IS 'A source content node of the derived node.';
COMMENT ON COLUMN content_node_sources.role
    IS 'How the source participates: primary, secondary or compared.';
COMMENT ON COLUMN content_node_sources.position
    IS 'Order of the source within the derivative.';
COMMENT ON COLUMN hierarchical_content_nodes.derivative_kind
    IS 'Derivative genre; NULL for a source document or book.';
COMMENT ON COLUMN hierarchical_content_nodes.derivative_variant
    IS 'Editorial variant within derivative_kind; NULL when not set.';
