import assert from "node:assert/strict";
import test from "node:test";

import { chunkIndexFromHash, chunkRangeContains } from "../src/lib/shared/document-anchor.js";

test("reads a chunk index from a location hash", () => {
    assert.equal(chunkIndexFromHash("#chunk-42"), 42);
    assert.equal(chunkIndexFromHash("chunk-7"), 7);
});

test("rejects a hash that is not a chunk anchor", () => {
    assert.equal(chunkIndexFromHash("#section-notes"), null);
    assert.equal(chunkIndexFromHash("#chunk-"), null);
    assert.equal(chunkIndexFromHash("#chunk-abc"), null);
    assert.equal(chunkIndexFromHash(""), null);
    assert.equal(chunkIndexFromHash(null), null);
});

test("tests whether a block range holds a chunk", () => {
    assert.equal(chunkRangeContains(4, 6, 5), true);
    assert.equal(chunkRangeContains(4, 6, 4), true);
    assert.equal(chunkRangeContains(4, 6, 6), true);
    assert.equal(chunkRangeContains(4, 6, 7), false);
    assert.equal(chunkRangeContains(4, 6, 3), false);
    assert.equal(chunkRangeContains(Number.NaN, 6, 5), false);
});
