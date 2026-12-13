-- Start of a chunk inside the source video, in seconds.
--
-- A video transcript may prefix each paragraph with an inline [mm:ss] marker.
-- The marker stays in content for display and citation; this column makes the
-- same position available as a typed value for the page and the MCP search.
-- A chunk without a timecode keeps NULL.

ALTER TABLE content_chunks
    ADD COLUMN start_seconds INTEGER
        CHECK (start_seconds >= 0);

COMMENT ON COLUMN content_chunks.start_seconds IS
    'Start of the passage in the source video, in seconds; null when the chunk has no timecode.';
