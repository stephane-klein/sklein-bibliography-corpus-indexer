import assert from "node:assert/strict";
import test from "node:test";

import {
    buildDocumentHeader,
    clampDocumentOffset,
    escapeTableCell,
    formatDocumentPage,
    formatOutline,
    isTruncatedOutline,
    isValidNanoid,
    nextOffsetFor,
} from "../src/lib/server/mcp/read-document.js";

test("accepts a 10-character lowercase nanoid", () => {
    assert.equal(isValidNanoid("lhmuuiaegd"), true);
});

test("rejects an invalid nanoid", () => {
    assert.equal(isValidNanoid("LHmuuiaegd"), false);
    assert.equal(isValidNanoid("short"), false);
    assert.equal(isValidNanoid(null), false);
});

test("clamps the document offset", () => {
    assert.equal(clampDocumentOffset(undefined), 0);
    assert.equal(clampDocumentOffset(-5), 0);
    assert.equal(clampDocumentOffset(42), 42);
    assert.equal(clampDocumentOffset(99_999_999_999), 10_000_000);
});

test("returns the next offset when the page is not the last", () => {
    assert.equal(nextOffsetFor({ offset: 0, pageChars: 50000, totalChars: 639526 }), 50000);
});

test("returns null when the page reaches the end", () => {
    assert.equal(nextOffsetFor({ offset: 600000, pageChars: 39526, totalChars: 639526 }), null);
    assert.equal(nextOffsetFor({ offset: 0, pageChars: 0, totalChars: 0 }), null);
});

test("builds the header for a Markdown-backed node", () => {
    assert.equal(
        buildDocumentHeader({
            nanoid: "lhmuuiaegd",
            offset: 0,
            nextOffset: 50000,
            totalChars: 639526,
            isContainer: false,
        }),
        "<!-- readDocument nanoid=lhmuuiaegd offset=0 next_offset=50000 total_chars=639526 container=false -->",
    );
});

test("builds the header for a container", () => {
    assert.equal(
        buildDocumentHeader({
            nanoid: "lhmuuiaegd",
            offset: 0,
            nextOffset: null,
            totalChars: 0,
            isContainer: true,
            sections: 46,
        }),
        "<!-- readDocument nanoid=lhmuuiaegd offset=0 next_offset=null total_chars=0 container=true sections=46 -->",
    );
});

test("adds the video duration to the header when set", () => {
    assert.equal(
        buildDocumentHeader({
            nanoid: "lhmuuiaegd",
            offset: 0,
            nextOffset: null,
            totalChars: 1200,
            isContainer: false,
            videoDurationSeconds: 964,
        }),
        "<!-- readDocument nanoid=lhmuuiaegd offset=0 next_offset=null total_chars=1200 " +
            "container=false video_duration_seconds=964 -->",
    );
});

test("adds the public url to the header", () => {
    assert.equal(
        buildDocumentHeader({
            nanoid: "lhmuuiaegd",
            offset: 0,
            nextOffset: null,
            totalChars: 1200,
            isContainer: false,
            url: "https://bibliography.test/documents/lhmuuiaegd/",
        }),
        "<!-- readDocument nanoid=lhmuuiaegd offset=0 next_offset=null total_chars=1200 " +
            "container=false url=https://bibliography.test/documents/lhmuuiaegd/ -->",
    );
});

test("escapes a table cell", () => {
    assert.equal(escapeTableCell("A | B\nC"), "A \\| B C");
    assert.equal(escapeTableCell(null), "");
});

test("formats a document page with its header", () => {
    assert.equal(formatDocumentPage({ header: "<!-- header -->", content: "# Title" }), "<!-- header -->\n# Title");
});

test("formats an empty container outline", () => {
    const text = formatOutline({ title: "Empty", rows: [], maxCharacters: 50000 });

    assert.match(text, /^# Empty/);
    assert.match(text, /This container has no sections\./);
    assert.equal(isTruncatedOutline(text), false);
});

test("formats a container outline and escapes titles", () => {
    const text = formatOutline({
        title: "A book",
        rows: [
            { depth: 1, nanoid: "aaaaaaaaaa", title: "Part | One", is_container: true, chars: 0, tokens: 0 },
            { depth: 2, nanoid: "bbbbbbbbbb", title: "Chapter 1", is_container: false, chars: 1200, tokens: 300 },
        ],
        maxCharacters: 50000,
    });

    assert.ok(text.includes("| 1 | aaaaaaaaaa | Part \\| One | container | 0 | 0 |"));
    assert.ok(text.includes("| 2 | bbbbbbbbbb | Chapter 1 | markdown | 1200 | 300 |"));
    assert.equal(isTruncatedOutline(text), false);
});

test("truncates a long container outline at a row boundary", () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
        depth: 1,
        nanoid: `node${String(index).padStart(6, "0")}`,
        title: `Section ${index} ${"x".repeat(40)}`,
        is_container: false,
        chars: 100,
        tokens: 25,
    }));

    const text = formatOutline({ title: "A book", rows, maxCharacters: 600 });

    assert.equal(isTruncatedOutline(text), true);
    assert.match(text, /\[outline truncated: \d+ of 20 sections\]/);
});

test("warns on each page when a model deduced the speaker names", () => {
    const header = (speakerAttribution) =>
        buildDocumentHeader({
            nanoid: "lhmuuiaegd",
            offset: 50000,
            nextOffset: null,
            totalChars: 60000,
            isContainer: false,
            speakerAttribution,
        });

    assert.match(header("text"), /speaker_attribution=text -->\n<!-- WARNING: .*can be wrong/);
    assert.doesNotMatch(header(null), /WARNING|speaker_attribution/);
});
