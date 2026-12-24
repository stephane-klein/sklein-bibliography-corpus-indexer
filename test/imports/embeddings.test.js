import assert from "node:assert/strict";
import test from "node:test";

import { embeddingTextOf } from "../../src/lib/server/imports/embedding-inputs.js";
import {
    buildEmbeddingBatches,
    buildEmbeddingPlans,
    buildEmbeddingTaskPlan,
    splitEmbeddingTexts,
} from "../../src/lib/server/imports/embeddings-stage.js";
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

test("prefixes a quotation with its attribution and role", () => {
    assert.equal(
        embeddingTextOf({
            heading_path: "Volume 1",
            quote_kind: "exergue",
            quote_attribution: "Joë BOUSQUET",
            text: "> Il y a une nuit dans la nuit.\n>\n> — Joë BOUSQUET",
        }),
        "Volume 1\n\nQuoted passage (epigraph, attributed to Joë BOUSQUET; not the document author):\n" +
            "> Il y a une nuit dans la nuit.\n>\n> — Joë BOUSQUET",
    );
});

test("labels a quotation without attribution", () => {
    assert.equal(
        embeddingTextOf({
            heading_path: "Volume 1",
            quote_kind: "citation",
            text: "> Une citation.",
        }),
        "Volume 1\n\nQuoted passage (quotation, no attribution; not the document author):\n> Une citation.",
    );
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
            input_format: "heading_path_quote_text_v2",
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

test("plans embedding batches per file and marks fully cached files succeeded", () => {
    const chunks = (title) => [
        {
            chunk_index: 0,
            heading_path: title,
            text: `Text of ${title}`,
            content_token_count: 2,
        },
    ];
    const sidecarFiles = [
        {
            relativePath: "a.md",
            manifest: { type: "manifest" },
            chunks: chunks("A"),
        },
        {
            relativePath: "b.md",
            manifest: { type: "manifest" },
            chunks: chunks("B"),
        },
    ];
    const artifactPrefix = "cache/prefix/";
    const plans = buildEmbeddingPlans(sidecarFiles);

    assert.equal(plans.length, 2);
    assert.equal(plans[0].batches[0].position, 0);
    assert.equal(plans[1].batches[0].position, 1);
    assert.match(plans[0].batches[0].cacheHash, /^sha256:[0-9a-f]{64}$/);

    const existingKeys = new Set([
        `${artifactPrefix}markdown/a.md.yaml`,
        `${artifactPrefix}markdown/a.md.embeddings.bin`,
    ]);
    const taskPlan = buildEmbeddingTaskPlan({ plans, existingKeys, artifactPrefix });

    assert.equal(taskPlan.tasks.length, 2);
    assert.equal(taskPlan.tasks[0].state, "succeeded");
    assert.equal(taskPlan.tasks[0].title, "a.md [batch 1/1]");
    assert.deepEqual(taskPlan.tasks[0].result, {
        path: "a.md",
        batch: 0,
        chunks: 1,
        cache_hit: true,
    });
    assert.equal(taskPlan.tasks[1].state, "pending");
    assert.equal(taskPlan.tasks[1].cache_key, plans[1].batches[0].cacheHash);
});
