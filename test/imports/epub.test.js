import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { extractEpubMetadata, readEpubBook } from "../../src/lib/server/imports/readers/epub.js";
import { importTitleSlug } from "../../src/lib/server/imports/slug.js";

const EPUB_PATH = fileURLToPath(
    new URL(
        "../../contents/books/an-inquiry-into-the-nature-and-causes-of-the-wealth-of-nations-by-smith-and-garnier/an-inquiry-into-the-nature-and-causes-of-the-wealth-of-nations-by-smith-and-garnier.epub",
        import.meta.url,
    ),
);

test("extracts EPUB metadata and raw TOC entries", () => {
    const book = readEpubBook(readFileSync(EPUB_PATH));

    assert.equal(book.metadata.title, "An Inquiry Into the Nature and Causes of the Wealth of Nations");
    assert.deepEqual(book.metadata.authors, ["Adam Smith", "M. Garnier"]);
    assert.deepEqual(book.metadata.contributors, []);
    assert.equal(book.metadata.language, "en");
    assert.equal(book.metadata.edition_date, "2011-12-03");
    assert.equal(book.metadata.source_kind, "epub");
    assert.equal(book.toc.title, book.metadata.title);
    assert.ok(book.toc.toc.length > 0);
    assert.equal(typeof book.toc.toc[0].title, "string");
    assert.match(book.toc.toc[0].slug, /^\d{2}-/);
    assert.equal(typeof book.toc.toc[0].path, "string");
    assert.equal(typeof book.toc.toc[0].href, "string");
});

test("builds a readable title slug", () => {
    assert.equal(
        importTitleSlug("An Inquiry Into the Nature and Causes of the Wealth of Nations"),
        "an-inquiry-into-the-nature-and-causes-of-the-wealth-of-nations",
    );
    assert.equal(importTitleSlug("Économie politique : principes"), "economie-politique-principes");
    assert.equal(importTitleSlug("   "), "untitled");
});

test("extracts EPUB authors in first name then last name order", () => {
    const metadata = extractEpubMetadata({
        package: {
            metadata: {
                "dc:title": "Book",
                "dc:creator": [{ "#text": "Doe, Jane" }, { "#text": "Jane Roe" }],
            },
        },
    });

    assert.deepEqual(metadata.authors, ["Jane Doe", "Jane Roe"]);
});

test("extracts the publisher and a valid ISBN from EPUB metadata", () => {
    const metadata = extractEpubMetadata({
        package: {
            metadata: {
                "dc:title": "Book",
                "dc:publisher": "Example Press",
                "dc:identifier": [{ "#text": "urn:isbn:978-0-14-032872-1" }, { "#text": "urn:uuid:1234" }],
            },
        },
    });

    assert.equal(metadata.publisher, "Example Press");
    assert.equal(metadata.isbn, "9780140328721");
});
