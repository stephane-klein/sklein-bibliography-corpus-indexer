import assert from "node:assert/strict";
import test from "node:test";

import { slideHash, slideIndexFromHash } from "../src/lib/shared/slide-hash.js";

test("reads a slide index from a location hash", () => {
    assert.equal(slideIndexFromHash("#/1", 5), 0);
    assert.equal(slideIndexFromHash("#/3", 5), 2);
    assert.equal(slideIndexFromHash("#/5", 5), 4);
    assert.equal(slideIndexFromHash("/3", 5), 2);
});

test("rejects a hash outside the deck or with another format", () => {
    assert.equal(slideIndexFromHash("#/0", 5), null);
    assert.equal(slideIndexFromHash("#/6", 5), null);
    assert.equal(slideIndexFromHash("#/abc", 5), null);
    assert.equal(slideIndexFromHash("#/2/", 5), null);
    assert.equal(slideIndexFromHash("#slide-2", 5), null);
    assert.equal(slideIndexFromHash("", 5), null);
    assert.equal(slideIndexFromHash(null, 5), null);
    assert.equal(slideIndexFromHash("#/1", 0), null);
});

test("formats a slide hash from a zero-based index", () => {
    assert.equal(slideHash(0), "#/1");
    assert.equal(slideHash(2), "#/3");
});
