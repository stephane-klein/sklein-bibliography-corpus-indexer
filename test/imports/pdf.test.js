import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { convertBookToMarkdown } from "../../src/lib/server/imports/markdown/book.js";
import { findStrokedBoxes } from "../../src/lib/server/imports/readers/pdf/boxes.js";
import { extractPdfFootnotes } from "../../src/lib/server/imports/readers/pdf/footnotes.js";
import { findHeadingBlock } from "../../src/lib/server/imports/readers/pdf/headings.js";
import { extractPageLines } from "../../src/lib/server/imports/readers/pdf/lines.js";
import { renderBookHtml } from "../../src/lib/server/imports/readers/pdf/render.js";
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

const styleMap = new Map([
    ["regular", { italic: false, bold: false }],
    ["italic", { italic: true, bold: false }],
    ["bold", { italic: false, bold: true }],
]);

const textItem = (str, x, y, fontName, fontSize = 15, width = str.length * 7) => ({
    str,
    transform: [fontSize, 0, 0, fontSize, x, y],
    width,
    height: fontSize,
    fontName,
});

test("keeps italic runs when extracting PDF lines", () => {
    const page = extractPageLines({
        pageNumber: 1,
        view: [0, 0, 600, 800],
        items: [
            textItem("Un", 80, 700, "regular", 15, 20),
            textItem("mot", 105, 700, "italic", 15, 30),
            textItem("ordinaire.", 140, 700, "regular", 15, 80),
        ],
        fontStyles: styleMap,
    });

    assert.equal(page.lines[0].text, "Un mot ordinaire.");
    assert.deepEqual(page.lines[0].runs, [
        { text: "Un ", italic: false, bold: false },
        { text: "mot", italic: true, bold: false },
        { text: " ordinaire.", italic: false, bold: false },
    ]);
});

test("attaches a drop cap and a superscript to their PDF lines", () => {
    const page = extractPageLines({
        pageNumber: 1,
        view: [0, 0, 600, 800],
        items: [
            textItem("D", 77, 579.7, "regular", 46.1, 33.5),
            textItem("ans", 115, 602.2, "regular", 15, 25),
            textItem("son", 145, 602.2, "regular", 15, 20),
            textItem("message.", 115, 579.7, "regular", 15, 50),
            textItem("[1]", 160, 586.5, "regular", 8.7, 10),
        ],
        fontStyles: styleMap,
    });

    assert.equal(page.lines[0].text, "Dans son");
    assert.equal(page.lines[1].text, "message.[1]");
});

test("renders a boxed PDF block as a callout", () => {
    const line = (text, y, boxed = false) => ({
        page: 1,
        text,
        runs: [{ text, italic: false, bold: false }],
        x0: boxed ? 92 : 77,
        x1: boxed ? 519 : 535,
        y,
        size: 15,
        artifact: false,
        boxed,
    });
    const html = renderBookHtml({
        pages: [
            {
                page: 1,
                height: 792,
                lines: [line("Corps.", 700), line("Encadré", 600, true), line("suite", 577.5, true)],
            },
        ],
        toc: [],
        isArtifact: () => false,
        bodySize: 15,
        endAnchor: null,
        bodyColumn: { left: 77, right: 535 },
    });

    assert.match(html, /<p>Corps\.<\/p>/);
    assert.match(html, /<aside class="callout" data-callout="encadre">\n<p>Encadré suite<\/p>\n<\/aside>/);
});

test("finds a stroked rectangle in PDF page coordinates", () => {
    const OPS = { save: 1, restore: 2, transform: 3, constructPath: 4, stroke: 5 };
    const operatorList = {
        fnArray: [OPS.save, OPS.transform, OPS.transform, OPS.constructPath, OPS.restore],
        argsArray: [
            null,
            [0.24, 0, 0, -0.24, 0, 792],
            [3.125, 0, 0, 3.125, 300, -15899.999],
            [
                OPS.stroke,
                [Float32Array.from([0, 7.5, 5324.5, 1, 616.5, 5324.5, 1, 616.5, 6868.5, 1, 7.5, 6868.5, 4])],
                [7.5, 5324.5, 616.5, 6868.5],
            ],
            null,
        ],
    };

    const [box] = findStrokedBoxes(operatorList, { OPS });

    assert.ok(Math.abs(box.x0 - 77.6) < 0.2);
    assert.ok(Math.abs(box.x1 - 534.4) < 0.2);
    assert.ok(Math.abs(box.y1 - 614.6) < 0.2);
});

test("finds a heading that starts in the middle of a PDF page", () => {
    const line = (text, y, size = 15, allBold = false) => ({
        text,
        y,
        size,
        allBold,
        centered: false,
        upper: false,
    });
    const block = findHeadingBlock(
        [
            line("Texte avant le titre.", 600),
            line("Construire un cadre général", 400, 27.5, true),
            line("unificateur et intégrateur", 368, 27.5, true),
            line("Texte après le titre.", 300),
        ],
        "Construire un cadre général unificateur et intégrateur",
        792,
        15,
    );

    assert.deepEqual(block, { start: 1, count: 2 });
});

test("places a mid-page PDF heading between the surrounding paragraphs", () => {
    const line = (text, y, size = 15, allBold = false) => ({
        page: 1,
        text,
        runs: [{ text, italic: false, bold: false }],
        x0: 77,
        x1: 535,
        y,
        size,
        allBold,
        artifact: false,
        boxed: false,
    });
    const html = renderBookHtml({
        pages: [
            {
                page: 1,
                height: 792,
                lines: [
                    line("Texte avant.", 700),
                    line("Titre du chapitre", 400, 27.5, true),
                    line("Suite du titre", 368, 27.5, true),
                    line("Texte après.", 300),
                ],
            },
        ],
        toc: [{ title: "Titre du chapitre", href: "book.xhtml#p0001", path: "01-chapitre" }],
        isArtifact: () => false,
        bodySize: 15,
        endAnchor: null,
        bodyColumn: { left: 77, right: 535 },
    });

    assert.ok(html.indexOf("Texte avant.") < html.indexOf('<h1 id="p0001">Titre du chapitre</h1>'));
    assert.ok(html.indexOf('<h1 id="p0001">Titre du chapitre</h1>') < html.indexOf("Texte après."));
    assert.equal((html.match(/Titre du chapitre/g) ?? []).length, 1);
    assert.doesNotMatch(html, /<p>Titre du chapitre/);
});

test("pairs a footnote marker with its endnote block and renders anchors", () => {
    const link = { rect: [300, 600, 312, 612], targetPage: 2, targetY: 433.5 };
    const referenceLine = {
        page: 1,
        text: "Texte [1].",
        runs: [
            { text: "Texte ", italic: false, bold: false },
            { text: "[1]", italic: false, bold: false, link },
            { text: ".", italic: false, bold: false },
        ],
        x0: 77,
        x1: 535,
        y: 600,
        size: 15,
        allBold: false,
        artifact: false,
        boxed: false,
    };
    const definitionLine = {
        page: 2,
        text: "[1] ↑ La note.",
        runs: [
            { text: "[1] ", italic: false, bold: false },
            { text: "↑ ", italic: false, bold: false },
            { text: "La note.", italic: false, bold: false },
        ],
        x0: 77,
        x1: 300,
        y: 422.2,
        size: 11.3,
        allBold: false,
        artifact: false,
        boxed: false,
    };
    const pages = [
        { page: 1, height: 792, lines: [referenceLine] },
        { page: 2, height: 792, lines: [definitionLine] },
    ];

    extractPdfFootnotes({ pages, isArtifact: () => false, bodySize: 15 });

    assert.equal(link.footnote.refId, "fnref-1");
    assert.equal(link.footnote.noteId, "fn-1");
    assert.equal(definitionLine.footnoteDefinition.label, "1");

    const html = renderBookHtml({
        pages,
        toc: [],
        isArtifact: () => false,
        bodySize: 15,
        endAnchor: null,
        bodyColumn: null,
    });

    assert.match(html, /<a id="fnref-1" href="#fn-1">\[1\]<\/a>/);
    assert.match(html, /<div id="fn-1"><a href="#fnref-1">↑<\/a><p>La note\.<\/p><\/div>/);
});

test("turns PDF footnote anchors into Markdown footnotes", () => {
    const html =
        '<!doctype html><html><body><h1 id="p0001">Chapitre</h1>' +
        '<p>Texte<a id="fnref-1" href="#fn-1">[1]</a>.</p>' +
        '<div id="fn-1"><a href="#fnref-1">↑</a><p>La note.</p></div>' +
        "</body></html>";
    const book = {
        kind: "pdf",
        opfDir: "",
        entries: {},
        spineHrefs: ["book.xhtml"],
        endAnchor: null,
        readText: () => html,
        readBytes: () => new Uint8Array(),
    };
    const converted = convertBookToMarkdown({
        book,
        config: { max_split_depth: 1, max_line_length: 120 },
        toc: [{ title: "Chapitre", path: "01-chapitre", href: "book.xhtml#p0001" }],
        sourceFileName: "test.pdf",
    });

    assert.match(converted.files[0].content, /Texte\[\^1\]\./);
    assert.match(converted.files[0].content, /\[\^1\]: La note\./);
    assert.doesNotMatch(converted.files[0].content, /fn-1/);
});

test("joins wrapped lines of a large display title into one paragraph", () => {
    const line = (text, y) => ({
        page: 1,
        text,
        runs: [{ text, italic: true, bold: true }],
        x0: 77,
        x1: 535,
        y,
        size: 25,
        allBold: true,
        artifact: false,
        boxed: false,
    });
    const html = renderBookHtml({
        pages: [
            {
                page: 1,
                height: 792,
                lines: [line("1) Une partie de la biologie est une", 495), line("sociologie qui s’ignore", 465.7)],
            },
        ],
        toc: [],
        isArtifact: () => false,
        bodySize: 15,
        endAnchor: null,
        bodyColumn: { left: 77, right: 535 },
    });

    assert.equal((html.match(/<p>/g) ?? []).length, 1);
    assert.match(html, /<em><strong>1\) Une partie de la biologie est une sociologie qui s’ignore<\/strong><\/em>/);
});
