-- Verification of a content node. These columns live on the unlogged corpus
-- table: a crash truncates them together with the nodes they describe, and a
-- re-import recreates the nodes.
ALTER TABLE hierarchical_content_nodes
    ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS verified_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;

COMMENT ON COLUMN hierarchical_content_nodes.verified_at IS
    'When the owner marked the document verified; NULL means not verified. Lost when the unlogged corpus table is truncated.';
COMMENT ON COLUMN hierarchical_content_nodes.verified_by_user_id IS
    'The owner who marked the node verified; NULL when the document is not verified or the account was deleted.';
