import assert from "node:assert/strict";
import test from "node:test";

import {
    normalizeAuthors,
    normalizeSlug,
    normalizeVideoDurationSeconds,
    resolveBookLanguage,
    titleOf,
} from "../src/markdown.js";

test("titleOf prefers title, then video_title, then the heading", () => {
    assert.equal(titleOf({ title: "A", video_title: "B" }, "# C\n", "fallback"), "A");
    assert.equal(titleOf({ video_title: "B" }, "# C\n", "fallback"), "B");
    assert.equal(titleOf({}, "# C\n", "fallback"), "C");
    assert.equal(titleOf({}, "body", "fallback"), "fallback");
});

test("normalizeAuthors formats inverted names and keeps natural order", () => {
    assert.deepEqual(normalizeAuthors(["Doe, Jane", "Jane Roe"]), ["Jane Doe", "Jane Roe"]);
    assert.deepEqual(normalizeAuthors("Doe, Jane"), ["Jane Doe"]);
    assert.deepEqual(normalizeAuthors(["", "Jane Doe"]), ["Jane Doe"]);
});

test("normalizeVideoDurationSeconds keeps a positive integer and rejects invalid values", () => {
    assert.equal(normalizeVideoDurationSeconds(964), 964);
    assert.equal(normalizeVideoDurationSeconds("964"), 964);
    assert.equal(normalizeVideoDurationSeconds(0), null);
    assert.equal(normalizeVideoDurationSeconds("0"), null);
    assert.equal(normalizeVideoDurationSeconds(-1), null);
    assert.equal(normalizeVideoDurationSeconds(1.5), null);
    assert.equal(normalizeVideoDurationSeconds("12.5"), null);
    assert.equal(normalizeVideoDurationSeconds("abc"), null);
    assert.equal(normalizeVideoDurationSeconds(null), null);
    assert.equal(normalizeVideoDurationSeconds(undefined), null);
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

test("resolveBookLanguage normalizes supported tags and rejects unsupported ones", () => {
    assert.equal(resolveBookLanguage("fr"), "fr");
    assert.equal(resolveBookLanguage("fr-BE"), "fr");
    assert.equal(resolveBookLanguage("fr_CA"), "fr");
    assert.equal(resolveBookLanguage("EN-us"), "en");
    assert.equal(resolveBookLanguage("fre"), "fr");
    assert.equal(resolveBookLanguage("fra"), "fr");
    assert.equal(resolveBookLanguage("eng"), "en");
    assert.equal(resolveBookLanguage(""), null);
    assert.equal(resolveBookLanguage(undefined), null);
    assert.throws(() => resolveBookLanguage("nl-NL"), /Unsupported book language "nl-NL"/);
    assert.throws(() => resolveBookLanguage("ger"), /Unsupported book language "ger"/);
});
