-- A collection can be a draft: only its owner can list it, read it or use it
-- as a search scope. New collections start as drafts; collections that already
-- existed stay published because the column is added with default false before
-- the default switches to true.
ALTER TABLE collections
    ADD COLUMN draft BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE collections
    ALTER COLUMN draft SET DEFAULT true;

COMMENT ON COLUMN collections.draft IS
    'When true, only the owner can list, read or scope a search with the collection.';
