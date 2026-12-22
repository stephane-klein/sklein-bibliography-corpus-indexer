import assert from "node:assert/strict";
import test from "node:test";

import { buildEmbeddingBatches, splitEmbeddingTexts } from "../../src/lib/server/imports/embeddings-stage.js";
import { decodeEmbeddingsFile, encodeEmbeddingsFile } from "../../src/lib/server/imports/embeddings-file.js";

test("splits embedding texts into bounded batches", () => {
    const texts = Array.from({ length: 130 }, (_, index) => `text ${index}`);
    const batches = splitEmbeddingTexts(texts);

    assert.deepEqual(
        batches.map((batch) => batch.length),
        [128, 2],
    );
    assert.equal(batches.flat().length, texts.length);
    assert.throws(() => splitEmbeddingTexts(["x".repeat(200_001)]), /exceeds 200000 characters/);
});

test("builds batches that keep their source chunks", () => {
    const chunks = Array.from({ length: 3 }, (_, index) => ({
        chunk_index: index,
        heading_path: `Book > Chapter ${index}`,
        text: `Text ${index}`,
        content_token_count: 2,
    }));
    const batches = buildEmbeddingBatches(chunks);

    assert.equal(batches.length, 1);
    assert.equal(batches[0].chunks.length, 3);
    assert.equal(batches[0].texts[0], "Book > Chapter 0\n\nText 0");
});

test("round-trips the embedding binary format", () => {
    const encoded = encodeEmbeddingsFile({
        header: {
            format: "float32le",
            format_version: 2,
            provider: "voyage",
            model: "voyage-4",
            dimension: 2,
            chunk_count: 2,
            source_content_chunks_hash: `sha256:${"a".repeat(64)}`,
            input_format: "heading_path_text_v1",
            input_type: "document",
            strategy: "standard",
            cost: { amount_usd: 0.00012, basis: "list_price", tokens: 2, price_per_million_tokens_usd: 0.06 },
        },
        embeddings: [
            [1, 2],
            [3, 4],
        ],
    });
    const decoded = decodeEmbeddingsFile(encoded);

    assert.equal(decoded.header.provider, "voyage");
    assert.equal(decoded.header.chunk_count, 2);
    assert.deepEqual(
        decoded.embeddings.map((embedding) => Array.from(embedding)),
        [
            [1, 2],
            [3, 4],
        ],
    );
});
