-- User-curated collection pages. A collection belongs to one user, presents
-- books and documents, and scopes a RAG search. The body is HTML imported by
-- the admin CLI; it is stored as-is and rendered under the application CSP.
-- The table is logged because a crash must not lose user data.
CREATE TABLE collections (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    nanoid        nanoid NOT NULL UNIQUE DEFAULT generate_nanoid(10),
    owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slug          TEXT NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    title         TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    body_html     TEXT NOT NULL DEFAULT ''
        CHECK (octet_length(body_html) <= 262144),
    UNIQUE (owner_user_id, slug)
);

COMMENT ON TABLE collections IS
    'A user-curated page that presents books and documents and scopes a RAG search.';
COMMENT ON COLUMN collections.nanoid IS
    'Stable public reference; the page URL is /collections/<nanoid>/<slug>.';
COMMENT ON COLUMN collections.slug IS
    'Human-readable segment, unique per owner.';
COMMENT ON COLUMN collections.body_html IS
    'HTML body imported by the admin CLI; stored as-is and rendered under the application CSP.';

CREATE INDEX idx_collections_owner_title ON collections (owner_user_id, title);

-- The items reference a content node by its nanoid, not by its slug: a slug
-- follows the source path and changes on a rename, while assign-nanoids writes
-- the nanoid into the source, so a re-import keeps it. A nanoid is also the
-- public identifier the body links use. No foreign key is possible because
-- hierarchical_content_nodes is unlogged.
CREATE TABLE collection_items (
    collection_id BIGINT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    node_nanoid   nanoid NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (collection_id, node_nanoid)
);

COMMENT ON TABLE collection_items IS
    'The books and documents a collection presents; one row per content node nanoid.';
COMMENT ON COLUMN collection_items.node_nanoid IS
    'Content node nanoid, pinned by assign-nanoids; no foreign key because hierarchical_content_nodes is unlogged.';

CREATE INDEX idx_collection_items_node ON collection_items (node_nanoid);

-- The trigger function is also in sqls/functions.sql, which replaces this
-- bootstrap copy on every `pnpm migrate`.
CREATE OR REPLACE FUNCTION trigger_collections_before_update_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

CREATE TRIGGER collections_set_updated_at
    BEFORE UPDATE ON collections
    FOR EACH ROW
    EXECUTE FUNCTION trigger_collections_before_update_set_updated_at();

COMMENT ON TRIGGER collections_set_updated_at ON collections IS
    'Sets collections.updated_at on every UPDATE so the column cannot go stale when a caller forgets it.';
