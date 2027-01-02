-- Lets an administrator choose if a dialogue video gets the names of its speakers.

ALTER TABLE imports ADD COLUMN speaker_attribution TEXT;

UPDATE imports SET speaker_attribution = 'text' WHERE source_url IS NOT NULL;

ALTER TABLE imports
    ADD CONSTRAINT imports_speaker_attribution_check
        CHECK (
            CASE
                WHEN source_url IS NULL THEN speaker_attribution IS NULL
                ELSE speaker_attribution IS NOT NULL AND speaker_attribution IN ('text', 'none')
            END
        );

COMMENT ON COLUMN imports.speaker_attribution IS
    'How the names of the speakers are found in a dialogue video: text means that a model deduces them from the transcript, none means that the document has no names. NULL for an uploaded file.';
