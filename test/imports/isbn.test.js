import assert from "node:assert/strict";
import test from "node:test";

import { findIsbn, normalizeIsbn } from "../../src/lib/server/imports/isbn.js";

test("normalizes valid ISBN-10 and ISBN-13 values", () => {
    assert.equal(normalizeIsbn("9780140328721"), "9780140328721");
    assert.equal(normalizeIsbn("978-0-14-032872-1"), "9780140328721");
    assert.equal(normalizeIsbn("urn:isbn:978-0-14-032872-1"), "9780140328721");
    assert.equal(normalizeIsbn("ISBN: 0-14-032872-6"), "0140328726");
    assert.equal(normalizeIsbn("0-8044-2957-X"), "080442957X");
});

test("rejects invalid ISBN values", () => {
    assert.equal(normalizeIsbn("9780140328722"), "");
    assert.equal(normalizeIsbn("12345"), "");
    assert.equal(normalizeIsbn("http://www.gutenberg.org/38194"), "");
    assert.equal(normalizeIsbn(""), "");
    assert.equal(normalizeIsbn(null), "");
});

test("finds the first valid ISBN and prefers an ISBN-13", () => {
    assert.equal(findIsbn(["http://www.gutenberg.org/38194", "0-14-032872-6", "978-0-14-032872-1"]), "9780140328721");
    assert.equal(findIsbn(["bad", "0-14-032872-6"]), "0140328726");
    assert.equal(findIsbn([["bad"], ["978-0-14-032872-1"]]), "9780140328721");
    assert.equal(findIsbn(["bad"]), "");
});
