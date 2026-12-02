import assert from "node:assert/strict";
import test from "node:test";

import { normalizeSlug, titleOf } from "../src/markdown.js";

test("titleOf prefers title, then video_title, then the heading", () => {
    assert.equal(titleOf({ title: "A", video_title: "B" }, "# C\n", "fallback"), "A");
    assert.equal(titleOf({ video_title: "B" }, "# C\n", "fallback"), "B");
    assert.equal(titleOf({}, "# C\n", "fallback"), "C");
    assert.equal(titleOf({}, "body", "fallback"), "fallback");
});

test("normalizeSlug keeps a relative slug and rejects invalid values", () => {
    assert.equal(normalizeSlug(" derived/foo "), "derived/foo");
    assert.equal(normalizeSlug("mr-phi/foo"), "mr-phi/foo");
    assert.equal(normalizeSlug(""), null);
    assert.equal(normalizeSlug("/foo"), null);
    assert.equal(normalizeSlug("foo/"), null);
    assert.equal(normalizeSlug("foo/../bar"), null);
    assert.equal(normalizeSlug(42), null);
});
