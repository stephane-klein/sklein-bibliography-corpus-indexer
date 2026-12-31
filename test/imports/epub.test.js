import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { strToU8, zipSync } from "fflate";

import { openEpub } from "../../src/lib/server/imports/converters/epub/source.js";
import { ConversionError } from "../../src/lib/server/imports/converters/lib/errors.js";
import { importTitleSlug } from "../../src/lib/server/imports/slug.js";
import { createEpub } from "./converters/epub-book.js";

const EPUB_PATH = fileURLToPath(
    new URL(
        "../../contents/books/an-inquiry-into-the-nature-and-causes-of-the-wealth-of-nations-by-smith-and-garnier/an-inquiry-into-the-nature-and-causes-of-the-wealth-of-nations-by-smith-and-garnier.epub",
        import.meta.url,
    ),
);

const metadataOf = (metadata) =>
    openEpub(createEpub({ "a.xhtml": "<p>Text</p>" }, [["One", "a.xhtml"]], { metadata })).metadata;

test("extracts EPUB metadata and TOC entries", () => {
    const { metadata, toc } = openEpub(readFileSync(EPUB_PATH));

    assert.equal(metadata.title, "An Inquiry Into the Nature and Causes of the Wealth of Nations");
    assert.deepEqual(metadata.authors, ["Adam Smith", "M. Garnier"]);
    assert.deepEqual(metadata.contributors, []);
    assert.equal(metadata.language, "en");
    assert.equal(metadata.edition_date, "2011-12-03");
    assert.ok(toc.length > 0);
    assert.equal(typeof toc[0].title, "string");
    assert.equal(typeof toc[0].href, "string");
});

test("refuses a file that is not an EPUB file or that has no table of contents", () => {
    assert.throws(() => openEpub(Buffer.from("not a zip")), ConversionError);
    assert.throws(() => openEpub(zipSync({ "a.txt": strToU8("text") })), ConversionError);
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
    const metadata = metadataOf(
        "<dc:title>Book</dc:title><dc:creator>Doe, Jane</dc:creator><dc:creator>Jane Roe</dc:creator>",
    );

    assert.deepEqual(metadata.authors, ["Jane Doe", "Jane Roe"]);
});

test("extracts the publisher and a valid ISBN from EPUB metadata", () => {
    const metadata = metadataOf(
        `<dc:title>Book</dc:title><dc:publisher>Example Press</dc:publisher>
        <dc:identifier>urn:isbn:978-0-14-032872-1</dc:identifier><dc:identifier>urn:uuid:1234</dc:identifier>`,
    );

    assert.equal(metadata.publisher, "Example Press");
    assert.equal(metadata.isbn, "9780140328721");
});
