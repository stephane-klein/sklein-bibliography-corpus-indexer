import assert from "node:assert/strict";
import test from "node:test";
import * as yaml from "js-yaml";

import { DOCUMENT_COPY_FORMATS, documentExportFields, formatDocumentsCopy } from "../src/lib/shared/documents-copy.js";

const ORIGIN = "https://corpus.example";

const book = {
    nanoid: "V1StGXR8_Z5jdHi6B-myT",
    title: "L'économie circulaire",
    authors: ["Claire Martin"],
    kind: "book",
    derivative_kind: null,
    original_published_date: "2024-03-12",
    source_url: null,
    source_kind: "epub",
    verification_state: "verified",
};

const derivative = {
    nanoid: "deriv-1",
    title: "Synthèse | La mémoire collective",
    authors: ["Julien Bernard", "Amélie Roux"],
    kind: "document",
    derivative_kind: "summary",
    original_published_date: null,
    source_url: "https://example.org/source",
    source_kind: "pdf",
    verification_state: "partial",
};

test("builds the exported fields of a document", () => {
    assert.deepEqual(documentExportFields(book, ORIGIN), {
        nanoid: "V1StGXR8_Z5jdHi6B-myT",
        title: "L'économie circulaire",
        authors: ["Claire Martin"],
        type: "book",
        published_at: "2024-03-12",
        source_url: null,
        source_kind: "epub",
        verification: "verified",
        url: "https://corpus.example/documents/V1StGXR8_Z5jdHi6B-myT/",
    });

    const derived = documentExportFields(derivative, `${ORIGIN}/`);
    assert.equal(derived.type, "summary");
    assert.equal(derived.url, "https://corpus.example/documents/deriv-1/");
});

test("lists the formats in display order", () => {
    assert.deepEqual(DOCUMENT_COPY_FORMATS, ["json", "yaml", "tsv", "md-items", "md-table"]);
});

test("formats JSON and YAML with the same rows", () => {
    const rows = JSON.parse(formatDocumentsCopy([book, derivative], "json", ORIGIN));

    assert.deepEqual(rows, [documentExportFields(book, ORIGIN), documentExportFields(derivative, ORIGIN)]);
    assert.deepEqual(yaml.load(formatDocumentsCopy([book, derivative], "yaml", ORIGIN)), rows);
});

test("formats TSV with a header row and single-line cells", () => {
    const text = formatDocumentsCopy(
        [{ ...book, title: "Titre\tavec\ttabulations\net ligne" }, derivative],
        "tsv",
        ORIGIN,
    );
    const lines = text.split("\n");

    assert.equal(lines.length, 3);
    assert.equal(lines[0], "nanoid\ttitle\tauthors\ttype\tpublished_at\tsource_url\tsource_kind\tverification\turl");
    assert.equal(
        lines[1],
        "V1StGXR8_Z5jdHi6B-myT\tTitre avec tabulations et ligne\tClaire Martin\tbook\t2024-03-12\t\tepub\tverified\thttps://corpus.example/documents/V1StGXR8_Z5jdHi6B-myT/",
    );
    assert.equal(
        lines[2],
        "deriv-1\tSynthèse | La mémoire collective\tJulien Bernard, Amélie Roux\tsummary\t\thttps://example.org/source\tpdf\tpartial\thttps://corpus.example/documents/deriv-1/",
    );
});

test("formats Markdown items", () => {
    assert.equal(
        formatDocumentsCopy([book, derivative], "md-items", ORIGIN),
        [
            "- **L'économie circulaire** — Claire Martin — *Book* — 2024-03-12 — [ouvrir](https://corpus.example/documents/V1StGXR8_Z5jdHi6B-myT/)",
            "- **Synthèse | La mémoire collective** — Julien Bernard, Amélie Roux — *Summary* — [ouvrir](https://corpus.example/documents/deriv-1/)",
        ].join("\n"),
    );
});

test("formats a Markdown table and escapes pipes", () => {
    assert.equal(
        formatDocumentsCopy([book, derivative], "md-table", ORIGIN),
        [
            "| Title | Authors | Type | Published on | Verification | URL |",
            "| --- | --- | --- | --- | --- | --- |",
            "| L'économie circulaire | Claire Martin | Book | 2024-03-12 | verified | https://corpus.example/documents/V1StGXR8_Z5jdHi6B-myT/ |",
            "| Synthèse \\| La mémoire collective | Julien Bernard, Amélie Roux | Summary |  | partial | https://corpus.example/documents/deriv-1/ |",
        ].join("\n"),
    );
});

test("rejects an unknown format", () => {
    assert.throws(() => formatDocumentsCopy([book], "xml", ORIGIN), /Unknown copy format: xml/);
});
