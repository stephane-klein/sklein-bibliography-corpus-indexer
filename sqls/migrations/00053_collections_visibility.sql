-- A collection has one visibility state: private (owner only), shared (owner
-- and the users listed in collection_shares) or public (every signed-in user).
-- draft stays separate and hides the collection from everyone but its owner.
-- Existing public collections become visibility = 'public'. The backfill
-- disables the updated_at trigger so the migration does not mark every
-- collection as modified.
ALTER TABLE collections
    ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
        CHECK (visibility IN ('private', 'shared', 'public'));

ALTER TABLE collections
    DISABLE TRIGGER collections_set_updated_at;

UPDATE collections
   SET visibility = 'public'
 WHERE public;

ALTER TABLE collections
    ENABLE TRIGGER collections_set_updated_at;

ALTER TABLE collections
    DROP COLUMN public;

COMMENT ON COLUMN collections.visibility IS
    'private: owner only; shared: owner and collection_shares; public: every signed-in user. Ignored while draft is true.';

CREATE TABLE collection_shares (
    collection_id BIGINT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (collection_id, user_id)
);

COMMENT ON TABLE collection_shares IS
    'Users a shared collection is visible to; only active when the collection is published and visibility = shared.';

CREATE INDEX idx_collection_shares_user ON collection_shares (user_id);
