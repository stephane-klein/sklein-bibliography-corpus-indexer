import assert from "node:assert/strict";
import test from "node:test";

import { formatAuthorName } from "../../src/lib/server/imports/author-name.js";

test("formats an inverted author name as first name then last name", () => {
    assert.equal(formatAuthorName("Doe, Jane"), "Jane Doe");
    assert.equal(formatAuthorName("  Doe ,  Jane "), "Jane Doe");
});

test("keeps an author name that is already in natural order", () => {
    assert.equal(formatAuthorName("Jane Doe"), "Jane Doe");
    assert.equal(formatAuthorName("Jane"), "Jane");
    assert.equal(formatAuthorName("Doe,"), "Doe,");
    assert.equal(formatAuthorName(""), "");
});
