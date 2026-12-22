import assert from "node:assert/strict";
import test from "node:test";

import { duplicateShaDetail, parseImportCreateQuery } from "../../src/lib/server/imports/upload.js";

test("parses import creation options with defaults", () => {
    const parsed = parseImportCreateQuery(new URLSearchParams({ file_name: "book.epub" }));

    assert.deepEqual(parsed, {
        ok: true,
        value: {
            fileName: "book.epub",
            contentType: "application/epub+zip",
            tocReviewEnabled: true,
            markdownCleanEnabled: true,
            llmBatchEnabled: false,
            pauseAtStage: null,
        },
    });
});

test("parses disabled options and pause stage", () => {
    const parsed = parseImportCreateQuery(
        new URLSearchParams({
            file_name: "book.pdf",
            toc_review: "0",
            markdown_clean: "false",
            batch: "1",
            pause_at: "embeddings",
        }),
    );

    assert.equal(parsed.ok, true);
    assert.equal(parsed.value.contentType, "application/pdf");
    assert.equal(parsed.value.tocReviewEnabled, false);
    assert.equal(parsed.value.markdownCleanEnabled, false);
    assert.equal(parsed.value.llmBatchEnabled, true);
    assert.equal(parsed.value.pauseAtStage, "embeddings");
});

test("rejects an invalid file name, flag or pause stage", () => {
    assert.match(parseImportCreateQuery(new URLSearchParams()).detail, /file_name/);
    assert.match(parseImportCreateQuery(new URLSearchParams({ file_name: "notes.txt" })).detail, /file_name/);
    assert.match(
        parseImportCreateQuery(new URLSearchParams({ file_name: "book.epub", toc_review: "yes" })).detail,
        /toc_review/,
    );
    assert.match(
        parseImportCreateQuery(new URLSearchParams({ file_name: "book.epub", pause_at: "unknown" })).detail,
        /pause_at/,
    );
});

test("builds a clear duplicate SHA-256 message", () => {
    const importMessage = duplicateShaDetail({
        existingImport: {
            import_id: "42",
            state: "pending",
            root_slug: "abc-title",
            title: "Title",
        },
    });
    const bookMessage = duplicateShaDetail({
        existingBook: { node_slug: "wealth-of-nations", root_nanoid: "aaaaaaaaaa" },
    });

    assert.match(importMessage, /import #42/);
    assert.match(importMessage, /abc-title/);
    assert.match(importMessage, /rerun/);
    assert.match(bookMessage, /wealth-of-nations/);
    assert.match(bookMessage, /aaaaaaaaaa/);
    assert.match(bookMessage, /Delete the book/);
});
