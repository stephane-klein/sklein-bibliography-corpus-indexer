import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { readPdfBook } from "../../src/lib/server/imports/readers/pdf/index.js";

const PDF_PATH = fileURLToPath(
    new URL(
        "../../contents/books/economy-studies-by-rethinking-economics/economy-studies-by-rethinking-economics.pdf",
        import.meta.url,
    ),
);

test("extracts PDF metadata and raw TOC entries", async () => {
    const book = await readPdfBook(await readFile(PDF_PATH), {
        fileName: "economy-studies-by-rethinking-economics.pdf",
    });

    assert.equal(book.metadata.title, "economy-studies-by-rethinking-economics");
    assert.deepEqual(book.metadata.authors, []);
    assert.equal(book.metadata.language, "nl-NL");
    assert.equal(book.metadata.edition_date, "2021-10-05");
    assert.equal(book.metadata.source_kind, "pdf");
    assert.equal(book.toc.title, book.metadata.title);
    assert.ok(book.toc.toc.length > 0);
    assert.equal(typeof book.toc.toc[0].title, "string");
    assert.match(book.toc.toc[0].slug, /^\d+-/);
    assert.match(book.toc.toc[0].href, /^book\.xhtml#/);
});

test("falls back to the file name when the PDF has no title", async () => {
    const book = await readPdfBook(await readFile(PDF_PATH), { fileName: "My Book.pdf" });

    assert.equal(book.metadata.title, "My Book");
});
