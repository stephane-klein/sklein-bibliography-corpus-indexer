import assert from "node:assert/strict";
import test from "node:test";

import { isInternalPath, safeReturnPath } from "../src/lib/shared/return-path.js";

test("accepts an internal path", () => {
    assert.equal(isInternalPath("/documents"), true);
    assert.equal(isInternalPath("/documents?page=2#section"), true);
    assert.equal(isInternalPath("/a-propos/"), true);
});

test("rejects an external or ambiguous path", () => {
    assert.equal(isInternalPath("https://example.com/"), false);
    assert.equal(isInternalPath("//example.com/"), false);
    assert.equal(isInternalPath("/\\example.com/"), false);
    assert.equal(isInternalPath("javascript:alert(1)"), false);
    assert.equal(isInternalPath("/with space"), false);
    assert.equal(isInternalPath("/with\nnewline"), false);
    assert.equal(isInternalPath(""), false);
    assert.equal(isInternalPath(null), false);
});

test("falls back when the value is not an internal path", () => {
    assert.equal(safeReturnPath("/documents", "/fallback/"), "/documents");
    assert.equal(safeReturnPath("https://example.com/", "/fallback/"), "/fallback/");
    assert.equal(safeReturnPath(null, "/fallback/"), "/fallback/");
});
