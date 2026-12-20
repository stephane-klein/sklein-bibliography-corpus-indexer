-- A published collection stays visible to its owner only until public is true.
-- Existing collections that were already published (draft false) keep their
-- visibility by starting public. The backfill disables the updated_at trigger
-- so the migration does not mark every collection as modified.
ALTER TABLE collections
    ADD COLUMN public BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE collections
    DISABLE TRIGGER collections_set_updated_at;

UPDATE collections
   SET public = true
 WHERE NOT draft;

ALTER TABLE collections
    ENABLE TRIGGER collections_set_updated_at;

COMMENT ON COLUMN collections.public IS
    'When true and draft is false, every signed-in user can see the collection in the web interface and through MCP.';
