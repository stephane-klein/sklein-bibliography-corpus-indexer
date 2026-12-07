-- Length of the source video of a document, in seconds.
--
-- The Markdown frontmatter of contents/single-document-texts/ may carry
-- video_duration_seconds. The import copies it to this column so the detail page
-- and the MCP tools read it without parsing metadata. NULL means the document
-- has no video source, or the frontmatter does not set the field.
--
-- The corpus tables are derived from contents/ and the embedding sidecars; a
-- re-import rebuilds this column like the other bibliographic fields.
ALTER TABLE hierarchical_content_nodes
    ADD COLUMN video_duration_seconds INTEGER
        CHECK (video_duration_seconds > 0);

COMMENT ON COLUMN hierarchical_content_nodes.video_duration_seconds
    IS 'Duration of the source video in seconds; NULL when the document has no video';
