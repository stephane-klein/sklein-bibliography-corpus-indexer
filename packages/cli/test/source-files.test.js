import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { discoverSourceFiles, hashFile, sourceContentType, uploadBookSourceFiles } from "../src/source-files.js";

test("sourceContentType accepts EPUB and PDF in any case", () => {
    assert.equal(sourceContentType("book.epub"), "application/epub+zip");
    assert.equal(sourceContentType("book.PDF"), "application/pdf");
    assert.equal(sourceContentType("book.md"), null);
});

test("discoverSourceFiles keeps only the top-level EPUB and PDF files", async (t) => {
    const bookDir = await mkdtemp(join(tmpdir(), "sklein-source-files-"));
    t.after(() => rm(bookDir, { recursive: true, force: true }));

    await writeFile(join(bookDir, "book.epub"), "epub");
    await writeFile(join(bookDir, "book.pdf"), "pdf");
    await writeFile(join(bookDir, "config.yaml"), "title: Test");
    await writeFile(join(bookDir, "book.md"), "text");

    const files = await discoverSourceFiles(bookDir);

    assert.deepEqual(files, [
        { fileName: "book.epub", contentType: "application/epub+zip" },
        { fileName: "book.pdf", contentType: "application/pdf" },
    ]);
});

test("hashFile returns the sha256:<hex> form", async (t) => {
    const bookDir = await mkdtemp(join(tmpdir(), "sklein-source-hash-"));
    t.after(() => rm(bookDir, { recursive: true, force: true }));

    const filePath = join(bookDir, "book.epub");
    await writeFile(filePath, "hello");

    assert.equal(await hashFile(filePath), "sha256:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
});

test("uploadBookSourceFiles sends each source file to the admin API", async (t) => {
    const bookDir = await mkdtemp(join(tmpdir(), "sklein-source-upload-"));
    t.after(() => rm(bookDir, { recursive: true, force: true }));

    await writeFile(join(bookDir, "book.epub"), "epub");
    await writeFile(join(bookDir, "book.pdf"), "pdf");

    const calls = [];
    const api = {
        async putFile(path, options) {
            calls.push({ path, options });
            return { file: { uploaded: true } };
        },
    };

    const counts = await uploadBookSourceFiles({
        api,
        bookDir,
        slug: "book",
        sourceKind: "epub",
        dryRun: false,
        skip: false,
    });

    assert.deepEqual(counts, { uploaded: 2, skipped: 0, missing: 0 });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].path, "/api/v1/admin/hierarchical-content-nodes/book/source-files/book.epub");
    assert.equal(calls[0].options.contentType, "application/epub+zip");
});

test("uploadBookSourceFiles can be skipped", async (t) => {
    const bookDir = await mkdtemp(join(tmpdir(), "sklein-source-skip-"));
    t.after(() => rm(bookDir, { recursive: true, force: true }));

    const counts = await uploadBookSourceFiles({
        api: {
            async putFile() {
                throw new Error("must not be called");
            },
        },
        bookDir,
        slug: "book",
        sourceKind: "pdf",
        dryRun: false,
        skip: true,
    });

    assert.deepEqual(counts, { uploaded: 0, skipped: 0, missing: 0 });
});
