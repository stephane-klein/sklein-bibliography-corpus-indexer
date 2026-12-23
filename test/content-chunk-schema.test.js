import assert from "node:assert/strict";
import test from "node:test";
import { safeParse } from "valibot";

import { contentChunkStartSecondsSchema, contentChunkSyncSchema } from "../src/lib/server/api-schemas/content-chunk.js";

const embedding = Array.from({ length: 1024 }, () => 0);

function chunk(overrides = {}) {
    return {
        chunk_index: 0,
        heading_path: "Video",
        content: "[0:03] Bonjour.",
        content_token_count: 4,
        embedding,
        ...overrides,
    };
}

function payload(chunks) {
    return {
        source_file: "single-document-texts/david-cayla/video.fr.md",
        source_file_hash: `sha256:${"a".repeat(64)}`,
        embedding_provider: "voyage",
        embedding_model: "voyage-4",
        embedding_dimension: 1024,
        embedding_strategy: "standard",
        embedding_input_format: "heading_path_quote_text_v2",
        embedding_input_type: "document",
        embedding_file: "video.fr.md.embeddings.bin",
        embedding_format: "float32le",
        chunk_count: chunks.length,
        chunks,
    };
}

test("accepts an optional start_seconds on a chunk", () => {
    assert.equal(safeParse(contentChunkSyncSchema, payload([chunk({ start_seconds: 3 })])).success, true);
    assert.equal(safeParse(contentChunkSyncSchema, payload([chunk({ start_seconds: null })])).success, true);
    assert.equal(safeParse(contentChunkSyncSchema, payload([chunk()])).success, true);
});

test("rejects a negative start_seconds", () => {
    assert.equal(safeParse(contentChunkSyncSchema, payload([chunk({ start_seconds: -1 })])).success, false);
});

test("validates the upgrade payload", () => {
    const request = {
        source_file: "single-document-texts/david-cayla/video.fr.md",
        chunks: [{ chunk_index: 0, start_seconds: 3, text: "[0:03] Bonjour." }],
    };

    assert.equal(safeParse(contentChunkStartSecondsSchema, request).success, true);
    assert.equal(
        safeParse(contentChunkStartSecondsSchema, {
            ...request,
            chunks: [{ ...request.chunks[0], start_seconds: -1 }],
        }).success,
        false,
    );
    assert.equal(
        safeParse(contentChunkStartSecondsSchema, { ...request, source_file: "/absolute/video.fr.md" }).success,
        false,
    );
});

test("accepts optional quotation metadata on a chunk", () => {
    assert.equal(
        safeParse(
            contentChunkSyncSchema,
            payload([chunk({ quote_kind: "exergue", quote_attribution: "Joë BOUSQUET" })]),
        ).success,
        true,
    );
    assert.equal(safeParse(contentChunkSyncSchema, payload([chunk({ quote_kind: "citation" })])).success, true);
    assert.equal(
        safeParse(contentChunkSyncSchema, payload([chunk({ quote_kind: null, quote_attribution: null })])).success,
        true,
    );
});

test("rejects invalid quotation metadata", () => {
    assert.equal(
        safeParse(contentChunkSyncSchema, payload([chunk({ quote_attribution: "Joë BOUSQUET" })])).success,
        false,
    );
    assert.equal(safeParse(contentChunkSyncSchema, payload([chunk({ quote_kind: "unknown" })])).success, false);
    assert.equal(
        safeParse(contentChunkSyncSchema, payload([chunk({ quote_kind: "exergue", quote_attribution: " " })])).success,
        false,
    );
});
