import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { convertBookToMarkdown } from "../../src/lib/server/imports/markdown/book.js";
import { readPdfContent } from "../../src/lib/server/imports/readers/pdf/content.js";
import { extractPdfMetadata, readPdfBook } from "../../src/lib/server/imports/readers/pdf/index.js";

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
    assert.equal(book.metadata.publisher, "");
    assert.equal(book.metadata.isbn, "");
    assert.equal(book.metadata.language, "nl-NL");
    assert.equal(book.metadata.edition_date, "2021-10-05");
    assert.equal(book.metadata.source_kind, "pdf");
    assert.equal(book.toc.title, book.metadata.title);
    assert.ok(book.toc.toc.length > 0);
    assert.equal(typeof book.toc.toc[0].title, "string");
    assert.match(book.toc.toc[0].slug, /^\d+-/);
    assert.match(book.toc.toc[0].href, /^book\.xhtml#/);
});

test("extracts PDF authors in first name then last name order", () => {
    const fromInfo = extractPdfMetadata({ info: { Title: "Book", Author: "Doe, Jane" } });
    const fromXmp = extractPdfMetadata({ xmp: { "dc:title": "Book", "dc:creator": "Doe, Jane" } });
    const naturalOrder = extractPdfMetadata({ info: { Title: "Book", Author: "Jane Doe" } });

    assert.deepEqual(fromInfo.authors, ["Jane Doe"]);
    assert.deepEqual(fromXmp.authors, ["Jane Doe"]);
    assert.deepEqual(naturalOrder.authors, ["Jane Doe"]);
});

test("falls back to the file name when the PDF has no title", async () => {
    const book = await readPdfBook(await readFile(PDF_PATH), { fileName: "My Book.pdf" });

    assert.equal(book.metadata.title, "My Book");
});

const IMAGE_PDF_PATH = fileURLToPath(new URL("../../fixtures/imports/pdf-with-image.pdf", import.meta.url));

test("extracts embedded PDF images and renders them in Markdown", async () => {
    const bytes = await readFile(IMAGE_PDF_PATH);
    const metadata = await readPdfBook(bytes, { fileName: "pdf-with-image.pdf" });
    const book = await readPdfContent({ bytes, toc: metadata.toc.toc });
    const converted = convertBookToMarkdown({
        book,
        config: { max_split_depth: 2 },
        toc: metadata.toc.toc,
        sourceFileName: "pdf-with-image.pdf",
    });

    assert.equal(book.kind, "pdf");
    assert.match(book.readText(), /<img src="images\/page-0001-1\.png"/);
    assert.equal(converted.images.length, 1);
    assert.equal(converted.images[0].name, "page-0001-1.png");
    assert.deepEqual([...converted.images[0].bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(converted.files.length, 1);
    assert.match(converted.files[0].content, /!\[Page 1 image 1\]\(images\/page-0001-1\.png\)/);
    assert.match(converted.files[0].content, /Sample page/);
});
