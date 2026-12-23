import {
    array,
    boolean,
    check,
    integer,
    minLength,
    minValue,
    nullable,
    number,
    object,
    optional,
    picklist,
    pipe,
    string,
} from "valibot";
import { relativeMarkdownPath } from "#lib/server/api-schemas/content-node.js";

const embeddingVector = pipe(
    array(number()),
    check((values) => values.length === 1024, "must contain 1024 dimensions"),
    check((values) => values.every((value) => Number.isFinite(value)), "must contain finite numbers"),
);

const quoteKind = picklist(["exergue", "citation"]);
const quoteAttribution = pipe(
    string(),
    minLength(1),
    check((value) => value.trim().length > 0, "must not be blank"),
);

const chunkSchema = pipe(
    object({
        chunk_index: pipe(number(), integer(), minValue(0)),
        heading_path: pipe(string(), minLength(1)),
        start_seconds: optional(nullable(pipe(number(), integer(), minValue(0)))),
        quote_kind: optional(nullable(quoteKind)),
        quote_attribution: optional(nullable(quoteAttribution)),
        content: pipe(string(), minLength(1)),
        content_token_count: pipe(number(), integer(), minValue(0)),
        embedding: embeddingVector,
    }),
    check(
        (chunk) => chunk.quote_attribution == null || chunk.quote_kind != null,
        "quote_attribution requires quote_kind",
    ),
);

// Metadata-only upgrade for video transcripts. The handler checks the chunk
// text against the imported content before it writes start_seconds.
export const contentChunkStartSecondsSchema = object({
    source_file: relativeMarkdownPath(),
    chunks: array(
        object({
            chunk_index: pipe(number(), integer(), minValue(0)),
            start_seconds: pipe(number(), integer(), minValue(0)),
            text: pipe(string(), minLength(1)),
        }),
    ),
});

export const contentChunkSyncSchema = object({
    source_file: relativeMarkdownPath(),
    source_file_hash: pipe(
        string(),
        check((value) => /^sha256:[0-9a-f]{64}$/.test(value), "must use the sha256:<64 hex> format"),
    ),
    embedding_provider: pipe(string(), minLength(1)),
    embedding_model: pipe(string(), minLength(1)),
    embedding_dimension: pipe(
        number(),
        integer(),
        check((value) => value === 1024, "must be 1024"),
    ),
    embedding_strategy: picklist(["standard", "contextualized"]),
    embedding_input_format: pipe(string(), minLength(1)),
    embedding_input_type: picklist(["document"]),
    embedding_file: pipe(string(), minLength(1)),
    embedding_format: pipe(string(), minLength(1)),
    chunk_count: pipe(number(), integer(), minValue(0)),
    chunks: array(chunkSchema),
    dry_run: optional(boolean()),
});
