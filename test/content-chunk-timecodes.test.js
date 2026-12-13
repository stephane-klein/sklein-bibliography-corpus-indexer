import assert from "node:assert/strict";
import test from "node:test";

import { normalizeChunkText, planStartSecondsUpdate } from "../src/lib/server/content-chunk-timecodes.js";

const existingChunks = [
    { chunk_index: 0, content: "[0:03] Bonjour\nle monde.", start_seconds: null },
    { chunk_index: 1, content: "Suite.", start_seconds: null },
];

test("compares chunk text after removing the marker and normalizing spaces", () => {
    assert.equal(normalizeChunkText("[0:03] Bonjour\nle monde."), "Bonjour le monde.");
    assert.equal(normalizeChunkText("Bonjour   le monde."), "Bonjour le monde.");
});

test("plans an update when the text matches and the value changes", () => {
    const plan = planStartSecondsUpdate({
        existingChunks,
        requestedChunks: [
            { chunk_index: 0, start_seconds: 3, text: "[0:03] Bonjour le monde." },
            { chunk_index: 1, start_seconds: 10, text: "Suite." },
        ],
    });

    assert.deepEqual(plan.updates, [
        { chunk_index: 0, start_seconds: 3 },
        { chunk_index: 1, start_seconds: 10 },
    ]);
    assert.deepEqual(plan.unchanged, []);
    assert.deepEqual(plan.missing, []);
    assert.deepEqual(plan.mismatched, []);
});

test("reports an unchanged value", () => {
    const plan = planStartSecondsUpdate({
        existingChunks: [{ chunk_index: 0, content: "Bonjour.", start_seconds: 3 }],
        requestedChunks: [{ chunk_index: 0, start_seconds: 3, text: "Bonjour." }],
    });

    assert.deepEqual(plan.updates, []);
    assert.deepEqual(plan.unchanged, [0]);
});

test("reports a missing chunk index", () => {
    const plan = planStartSecondsUpdate({
        existingChunks,
        requestedChunks: [{ chunk_index: 7, start_seconds: 3, text: "Bonjour." }],
    });

    assert.deepEqual(plan.missing, [7]);
});

test("reports a chunk whose text changed", () => {
    const plan = planStartSecondsUpdate({
        existingChunks,
        requestedChunks: [{ chunk_index: 0, start_seconds: 3, text: "Autre chose." }],
    });

    assert.deepEqual(plan.mismatched, [0]);
    assert.deepEqual(plan.updates, []);
});
