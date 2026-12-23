-- Quote metadata for retrieval: chunks inside a quotation keep the quotation
-- type and attribution so the LLM does not attribute the words to the book
-- author.

ALTER TABLE content_chunks
    ADD COLUMN quote_kind TEXT CHECK (quote_kind IN ('exergue', 'citation')),
    ADD COLUMN quote_attribution TEXT;

ALTER TABLE content_chunks
    ADD CONSTRAINT content_chunks_quote_attribution_requires_kind
        CHECK (quote_attribution IS NULL OR quote_kind IS NOT NULL);

ALTER TABLE content_chunks
    ALTER COLUMN embedding_input_format SET DEFAULT 'heading_path_quote_text_v2';

COMMENT ON COLUMN content_chunks.quote_kind IS
    'Quotation type: exergue (opening epigraph) or citation; null for ordinary text.';
COMMENT ON COLUMN content_chunks.quote_attribution IS
    'Attribution extracted from a quotation, without the leading em dash; null when unattributed or not a quote.';
