import assert from "node:assert/strict";
import test from "node:test";

import { splitSlides } from "../src/lib/server/split-slides.js";

test("splits slides on a separator line surrounded by blank lines", () => {
    assert.deepEqual(splitSlides("First.\n\n---\n\nSecond.\n"), ["First.", "Second."]);
});

test("keeps a setext heading as one slide", () => {
    assert.deepEqual(splitSlides("Title\n---\n\nBody.\n"), ["Title\n---\n\nBody."]);
});

test("ignores separators inside a fenced code block", () => {
    const source = "Before.\n\n```\n---\n```\n\n---\n\nAfter.\n";

    assert.deepEqual(splitSlides(source), ["Before.\n\n```\n---\n```", "After."]);
});

test("ignores a short fence inside a longer fence", () => {
    const source = "````\n```\n---\n```\n````\n\n---\n\nAfter.\n";

    assert.deepEqual(splitSlides(source), ["````\n```\n---\n```\n````", "After."]);
});

test("filters empty slides", () => {
    assert.deepEqual(splitSlides("---\n\n---\n\nBody.\n\n---\n"), ["Body."]);
});

test("normalises Windows line endings", () => {
    assert.deepEqual(splitSlides("First.\r\n\r\n---\r\n\r\nSecond.\r\n"), ["First.", "Second."]);
});

test("returns one slide when there is no separator", () => {
    assert.deepEqual(splitSlides("Only one slide.\n"), ["Only one slide."]);
});

test("returns no slide for an empty source", () => {
    assert.deepEqual(splitSlides(""), []);
    assert.deepEqual(splitSlides(null), []);
});
