-- Owner of a content node. The column lives on the unlogged corpus table: a
-- crash truncates it together with the nodes it describes, and a re-import
-- recreates the nodes.
ALTER TABLE hierarchical_content_nodes
    ADD COLUMN owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;

COMMENT ON COLUMN hierarchical_content_nodes.owner_user_id IS
    'User who imported the node. This migration assigns existing nodes to the first active administrator. Lost when the unlogged corpus table is truncated.';

-- Existing documents belong to the first active administrator when this
-- version is deployed. On a fresh database there are no nodes yet.
UPDATE hierarchical_content_nodes
   SET owner_user_id = (
       SELECT id
         FROM users
        WHERE is_admin = TRUE
          AND is_active = TRUE
        ORDER BY created_at ASC, id ASC
        LIMIT 1
   )
 WHERE owner_user_id IS NULL
   AND EXISTS (
       SELECT 1
         FROM users
        WHERE is_admin = TRUE
          AND is_active = TRUE
   );
