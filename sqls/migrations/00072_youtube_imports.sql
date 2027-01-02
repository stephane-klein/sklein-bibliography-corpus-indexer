-- Lets an import start from a YouTube video. Such an import has a source URL and no
-- uploaded file. An administrator can also confirm the authors that the model proposed.

ALTER TABLE imports
    ALTER COLUMN source_file_name DROP NOT NULL,
    ALTER COLUMN source_content_type DROP NOT NULL,
    ALTER COLUMN source_byte_size DROP NOT NULL,
    ALTER COLUMN source_object_key DROP NOT NULL,
    ADD COLUMN source_url TEXT,
    ADD COLUMN authors_confirmation_required BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN confirmed_authors TEXT[],
    ADD CONSTRAINT imports_source_url_check
        CHECK (source_url ~ '^https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}$'),
    ADD CONSTRAINT imports_source_file_or_url_check
        CHECK (
            CASE
                WHEN source_url IS NULL THEN
                    num_nulls(source_file_name, source_content_type, source_byte_size, source_object_key) = 0
                ELSE
                    num_nonnulls(source_file_name, source_content_type, source_byte_size, source_object_key) = 0
            END
        ),
    ADD CONSTRAINT imports_confirmed_authors_check
        CHECK (confirmed_authors IS NULL OR cardinality(confirmed_authors) > 0);

COMMENT ON TABLE imports IS
    'One source, an uploaded EPUB or PDF file or a YouTube video, and its import pipeline state. An uploaded file lives in the imports bucket; root_nanoid is the stable root node identity assigned at creation.';
COMMENT ON COLUMN imports.source_file_name IS
    'Original file name of the uploaded source file. NULL for a YouTube video.';
COMMENT ON COLUMN imports.source_content_type IS
    'Uploaded source media type: application/epub+zip or application/pdf. NULL for a YouTube video.';
COMMENT ON COLUMN imports.source_byte_size IS
    'Uploaded source size in bytes, checked against the streamed object. NULL for a YouTube video.';
COMMENT ON COLUMN imports.source_sha256 IS
    'Fingerprint of the source in sha256:<hex> format: the SHA-256 of the uploaded file, or of the text youtube:<video id>. The same fingerprint cannot exist in another active import.';
COMMENT ON COLUMN imports.source_object_key IS
    'Object key of the source file in the imports bucket: imports/<import-id>/source/<file-name>. NULL for a YouTube video.';
COMMENT ON COLUMN imports.source_url IS
    'Canonical URL of the YouTube video: https://www.youtube.com/watch?v=<video id>. NULL for an uploaded file.';
COMMENT ON COLUMN imports.state IS
    'pending: queued or waiting for a worker; running: a stage is executing; waiting_confirmation: a readable slug conflict or the proposed authors await admin confirmation; paused: stopped before a stage or by a pause now request; succeeded: all stages succeeded or skipped; failed: a stage failed; cancelled: an administrator cancelled the import.';
COMMENT ON COLUMN imports.authors_confirmation_required IS
    'True when the metadata stage proposed no author or an author that the corpus does not know, until an administrator confirms the authors.';
COMMENT ON COLUMN imports.confirmed_authors IS
    'Authors that an administrator confirmed or corrected. They replace the proposed authors and survive a rerun. NULL when nobody confirmed them.';
