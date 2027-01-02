import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as yaml from "js-yaml";

import { buildImportDocuments } from "../../src/lib/server/imports/book-files.js";
import { buildChunkDocument } from "../../src/lib/server/imports/chunks-stage.js";
import { parseMarkdown } from "../../src/lib/server/imports/markdown-files.js";

const BOOK_DIR = fileURLToPath(
    new URL("../../contents/books/principales-of-political-economy-by-john-stuart-mill", import.meta.url),
);

test("chunks and sidecars match the existing CLI corpus files", () => {
    const config = yaml.load(readFileSync(join(BOOK_DIR, "config.yaml"), "utf8"));
    const markdownDir = join(BOOK_DIR, "markdown");
    const relativePaths = readdirSync(markdownDir, { recursive: true })
        .filter((fileName) => fileName.endsWith(".md"))
        .map((fileName) => fileName.split(sep).join("/"))
        .sort();
    const files = relativePaths.map((relativePath) => {
        const raw = readFileSync(join(markdownDir, relativePath), "utf8");
        const { frontmatter, body } = parseMarkdown(raw);
        return { relativePath, raw, frontmatter, body };
    });
    const documents = buildImportDocuments({ config, files });
    const sidecarPaths = readdirSync(markdownDir, { recursive: true })
        .filter((fileName) => fileName.endsWith(".md.yaml"))
        .map((fileName) => fileName.split(sep).join("/"))
        .sort();

    assert.equal(documents.length, 66);
    assert.equal(sidecarPaths.length, 59);
    let limitedDocumentCount = 0;

    for (const document of documents) {
        const built = buildChunkDocument(document);
        const sidecarPath = join(markdownDir, `${document.relativePath}.yaml`);

        if (!existsSync(sidecarPath)) {
            assert.match(document.relativePath, /\/00-index\.md$/);
            assert.equal(built.chunks.length, 0);
            continue;
        }

        const sidecar = yaml.load(readFileSync(sidecarPath, "utf8"));
        const existingManifest = { ...sidecar.manifest };
        assert.equal(
            existingManifest.source_file,
            `books/principales-of-political-economy-by-john-stuart-mill/markdown/${document.relativePath}`,
        );
        existingManifest.source_file = built.manifest.source_file;

        for (const field of [
            "embedding_provider",
            "embedding_model",
            "dimension",
            "embedding_file",
            "embedding_format",
            "embedding_input_format",
            "embedding_input_type",
            "embedding_strategy",
        ]) {
            delete existingManifest[field];
        }

        assert.deepEqual(built.manifest, existingManifest, `manifest differs for ${document.relativePath}`);
        assert.deepEqual(built.chunks, sidecar.chunks, `chunks differ for ${document.relativePath}`);

        if (built.chunks.length > 2) {
            const limited = buildChunkDocument(document, { maxChunksPerDocument: 2 });
            assert.equal(limited.chunks.length, 2);
            assert.deepEqual(limited.chunks, built.chunks.slice(0, 2));
            assert.deepEqual(limited.manifest, { ...built.manifest, chunk_count: 2 });
            limitedDocumentCount += 1;
        }
    }

    assert.ok(limitedDocumentCount > 0);
});
