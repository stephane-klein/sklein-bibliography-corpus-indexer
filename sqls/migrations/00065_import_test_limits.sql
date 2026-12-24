-- Optional limits for administrator test imports. NULL means the import is
-- complete for that dimension. max_documents limits the Markdown content
-- documents kept by the markdown stage; max_chunks_per_document limits the
-- chunks written per document by the chunks stage.

ALTER TABLE imports
    ADD COLUMN max_documents INT,
    ADD COLUMN max_chunks_per_document INT;

ALTER TABLE imports
    ADD CONSTRAINT imports_max_documents_check CHECK (max_documents IS NULL OR max_documents > 0),
    ADD CONSTRAINT imports_max_chunks_per_document_check
        CHECK (max_chunks_per_document IS NULL OR max_chunks_per_document > 0);

COMMENT ON COLUMN imports.max_documents IS
    'Maximum number of Markdown content documents kept by the markdown stage for an administrator test import; NULL keeps every document. Parent 00-index.md pages required by the book tree are kept.';
COMMENT ON COLUMN imports.max_chunks_per_document IS
    'Maximum number of chunks per document written by the chunks stage for an administrator test import; NULL keeps every chunk.';
