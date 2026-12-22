import assert from "node:assert/strict";
import test from "node:test";
import {
    MAX_SOURCE_FILE_BYTES,
    bookSourceKey,
    getStorageConfig,
    importSourceKey,
    isImportsStorageConfigured,
    isStorageConfigured,
    sourceContentType,
    validateSourceFileName,
} from "../src/lib/server/storage.js";

const ENV_NAMES = [
    "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT",
    "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_REGION",
    "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_BUCKET",
    "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET",
    "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_IMPORTS_BUCKET",
    "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ACCESS_KEY",
    "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_SECRET_KEY",
];

test("sourceContentType recognises the two supported formats", () => {
    assert.equal(sourceContentType("book.epub"), "application/epub+zip");
    assert.equal(sourceContentType("book.pdf"), "application/pdf");
    assert.equal(sourceContentType("book.txt"), null);
});

test("validateSourceFileName rejects path traversal and unknown formats", () => {
    assert.equal(validateSourceFileName("book.epub"), "application/epub+zip");
    assert.equal(validateSourceFileName("../book.epub"), null);
    assert.equal(validateSourceFileName("folder/book.pdf"), null);
    assert.equal(validateSourceFileName("book.txt"), null);
    assert.equal(validateSourceFileName(""), null);
});

test("bookSourceKey builds one key per book and file", () => {
    assert.equal(
        bookSourceKey("principles-of-political-economy", "mill.epub"),
        "books/principles-of-political-economy/mill.epub",
    );
    assert.throws(() => bookSourceKey("a/b", "mill.epub"));
    assert.throws(() => bookSourceKey("book", "../mill.epub"));
});

test("importSourceKey builds one key per import and file", () => {
    assert.equal(importSourceKey("42", "book.pdf"), "imports/42/source/book.pdf");
    assert.throws(() => importSourceKey("0", "book.epub"));
    assert.throws(() => importSourceKey("a/b", "book.epub"));
    assert.throws(() => importSourceKey("42", "note.txt"));
});

test("isStorageConfigured needs the endpoint, bucket and credentials", (t) => {
    const previous = Object.fromEntries(ENV_NAMES.map((name) => [name, process.env[name]]));
    t.after(() => {
        for (const name of ENV_NAMES) {
            if (previous[name] === undefined) {
                delete process.env[name];
            } else {
                process.env[name] = previous[name];
            }
        }
    });

    for (const name of ENV_NAMES) {
        delete process.env[name];
    }

    assert.equal(isStorageConfigured(), false);
    assert.equal(isImportsStorageConfigured(), false);

    process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ENDPOINT = "http://127.0.0.1:9000";
    process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_BUCKET = "sources";
    process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_ACCESS_KEY = "key";
    process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_SECRET_KEY = "secret";

    assert.equal(isStorageConfigured(), true);
    assert.equal(isImportsStorageConfigured(), false);
    assert.equal(getStorageConfig().pagesBucket, null);
    assert.equal(getStorageConfig().importsBucket, null);

    process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_PAGES_BUCKET = "pages";
    process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_S3_IMPORTS_BUCKET = "imports";

    assert.equal(getStorageConfig().pagesBucket, "pages");
    assert.equal(getStorageConfig().importsBucket, "imports");
    assert.equal(isImportsStorageConfigured(), true);
    assert.equal(MAX_SOURCE_FILE_BYTES, 256 * 1024 * 1024);
});
