import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as yaml from "js-yaml";

import { convertBookToMarkdown, readMarkdownOptions } from "../../src/lib/server/imports/markdown/book.js";
import { readEpubContent } from "../../src/lib/server/imports/markdown/epub-source.js";
import { readEpubBook } from "../../src/lib/server/imports/readers/epub.js";

const BOOK_DIR = fileURLToPath(
    new URL("../../contents/books/principales-of-political-economy-by-john-stuart-mill", import.meta.url),
);
const EPUB_NAME = "principales-of-political-economy-by-john-stuart-mill.epub";

function convertFixture() {
    const bytes = readFileSync(join(BOOK_DIR, EPUB_NAME));
    const metadata = readEpubBook(bytes);
    const config = yaml.load(readFileSync(join(BOOK_DIR, "config.yaml"), "utf8"));

    // The corpus files were generated before structure analysis. Keep the
    // legacy conversion path to check that the ported algorithm still matches.
    return convertBookToMarkdown({
        book: readEpubContent(bytes),
        config,
        toc: metadata.toc.toc,
        sourceFileName: EPUB_NAME,
        analyzeStructure: false,
    });
}

test("keeps the legacy EPUB fixture output stable without structure analysis", () => {
    const converted = convertFixture();
    const markdownDir = join(BOOK_DIR, "markdown");
    const existingPaths = readdirSync(markdownDir, { recursive: true })
        .filter((fileName) => fileName.endsWith(".md"))
        .map((fileName) => fileName.split(sep).join("/"))
        .sort();
    const generatedPaths = converted.files.map((file) => file.path).sort();

    assert.deepEqual(generatedPaths, existingPaths);

    for (const file of converted.files) {
        const existing = readFileSync(join(markdownDir, file.path), "utf8");
        assert.equal(file.content, existing, `Markdown differs for ${file.path}`);
    }

    const existingImages = readdirSync(join(markdownDir, "images")).sort();
    const generatedImages = converted.images.map((image) => image.name).sort();

    assert.deepEqual(generatedImages, existingImages);

    for (const image of converted.images) {
        assert.deepEqual(Buffer.from(image.bytes), readFileSync(join(markdownDir, "images", image.name)));
    }

    assert.equal(converted.kind, "epub");
    assert.ok(converted.files.some((file) => file.content.includes("](images/")));
    assert.ok(converted.tocEntries > 0);
});

test("validates the Markdown split depth and line length", () => {
    assert.deepEqual(readMarkdownOptions({ max_split_depth: 2 }), {
        maxSplitDepth: 2,
        maxLineLength: 120,
    });
    assert.throws(() => readMarkdownOptions({}), /max_split_depth/);
    assert.throws(() => readMarkdownOptions({ max_split_depth: 2, max_line_length: -1 }), /max_line_length/);
});
