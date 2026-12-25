-- Imports that were rerun after a book deletion recreated the root content
-- node without clearing imports.root_deleted_at. Clear the stale deletion
-- marker when the root node exists again. The index stage now clears this
-- marker when it completes.

UPDATE imports i
   SET root_deleted_at = NULL
 WHERE i.root_deleted_at IS NOT NULL
   AND EXISTS (
       SELECT 1
         FROM hierarchical_content_nodes n
        WHERE n.nanoid = i.root_nanoid
          AND n.parent_id IS NULL
   );

COMMENT ON COLUMN imports.root_deleted_at IS
    'When the imported book was deleted; cleared when the index stage recreates the book. The import, its stages and its cache remain as history.';
