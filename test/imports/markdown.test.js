import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { summarizeEpubReport } from "../../src/lib/server/imports/book-conversion.js";
import { chunkMarkdown } from "../../src/lib/server/imports/chunking.js";
import { convertEpub } from "../../src/lib/server/imports/converters/epub/convert.js";
import { epubFiles } from "../../src/lib/server/imports/converters/epub/files.js";
import { parseMarkdown } from "../../src/lib/server/imports/markdown-files.js";

const EPUB_NAME = "principales-of-political-economy-by-john-stuart-mill.epub";
const EPUB_PATH = fileURLToPath(
    new URL(`../../contents/books/principales-of-political-economy-by-john-stuart-mill/${EPUB_NAME}`, import.meta.url),
);

test("converts a whole EPUB book without a model and loses no word", async () => {
    const book = await convertEpub(readFileSync(EPUB_PATH), { fileName: EPUB_NAME });
    const files = [...epubFiles(book, EPUB_NAME)].filter(([path]) => path.endsWith(".md"));
    const summary = summarizeEpubReport(book.report);
    const images = files.flatMap(([, text]) => [...text.matchAll(/\]\(images\/([^)\s]+)/gu)].map((match) => match[1]));

    assert.ok(files.length > 50);
    assert.equal(summary.missing_words, 0);
    assert.ok(summary.words > 100_000);
    assert.ok(summary.removed_sections.length > 0);
    assert.deepEqual([...new Set(images)].sort(), [...book.images.keys()].sort());

    for (const [path, text] of files) {
        const { frontmatter, body } = parseMarkdown(text);

        assert.equal(typeof frontmatter.title, "string", path);
        assert.ok(chunkMarkdown(body, "Mill"), path);
    }
});
