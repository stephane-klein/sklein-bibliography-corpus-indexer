import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { runBetaImportCreate } from "../src/beta-import-create.js";

const BASE_URL = "https://example.test";

function mockFetch(t, respond) {
    const calls = [];
    const originalFetch = globalThis.fetch;

    t.after(() => {
        globalThis.fetch = originalFetch;
    });

    globalThis.fetch = async (url, options) => {
        calls.push({ url, options });

        return respond();
    };

    return calls;
}

async function withFile(run) {
    const directory = await mkdtemp(join(tmpdir(), "beta-import-"));

    try {
        const filePath = join(directory, "book.epub");
        const content = Buffer.from("epub-bytes");
        await writeFile(filePath, content);
        await run({ filePath, content });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

test("streams the file and sends the import options", async (t) => {
    await withFile(async ({ filePath, content }) => {
        const calls = mockFetch(t, () =>
            Response.json({
                data: {
                    id: "42",
                    state: "pending",
                    root_nanoid: "aaaaaaaaaa",
                    source_file_name: "book.epub",
                },
            }),
        );

        const result = await runBetaImportCreate({
            filePath,
            tocReview: false,
            markdownClean: true,
            pauseAt: "metadata",
            batch: true,
            url: BASE_URL,
            token: "secret-token",
        });

        assert.equal(result.id, "42");
        assert.equal(calls.length, 1);
        const url = new URL(calls[0].url);
        assert.equal(url.origin + url.pathname, `${BASE_URL}/api/v1/admin/imports`);
        assert.equal(url.searchParams.get("file_name"), "book.epub");
        assert.equal(url.searchParams.get("toc_review"), "0");
        assert.equal(url.searchParams.get("markdown_clean"), "1");
        assert.equal(url.searchParams.get("batch"), "1");
        assert.equal(url.searchParams.get("pause_at"), "metadata");
        assert.equal(calls[0].options.method, "POST");
        assert.equal(calls[0].options.headers["Content-Type"], "application/epub+zip");
        assert.equal(calls[0].options.headers["Content-Length"], String(content.length));
        assert.equal(
            calls[0].options.headers["X-Content-SHA256"],
            `sha256:${createHash("sha256").update(content).digest("hex")}`,
        );
    });
});

test("sends test mode limits and lets explicit limits override the defaults", async (t) => {
    await withFile(async ({ filePath }) => {
        const calls = mockFetch(t, () =>
            Response.json({
                data: {
                    id: "43",
                    state: "pending",
                    root_nanoid: "bbbbbbbbbb",
                    source_file_name: "book.epub",
                },
            }),
        );

        await runBetaImportCreate({
            filePath,
            testMode: true,
            url: BASE_URL,
            token: "secret-token",
        });
        await runBetaImportCreate({
            filePath,
            testMode: true,
            maxDocuments: 6,
            maxChunksPerDocument: 3,
            url: BASE_URL,
            token: "secret-token",
        });
        await runBetaImportCreate({
            filePath,
            maxDocuments: 2,
            url: BASE_URL,
            token: "secret-token",
        });

        assert.equal(calls.length, 3);
        const defaults = new URL(calls[0].url);
        assert.equal(defaults.searchParams.get("max_documents"), "4");
        assert.equal(defaults.searchParams.get("max_chunks_per_document"), "2");
        const overridden = new URL(calls[1].url);
        assert.equal(overridden.searchParams.get("max_documents"), "6");
        assert.equal(overridden.searchParams.get("max_chunks_per_document"), "3");
        const documentsOnly = new URL(calls[2].url);
        assert.equal(documentsOnly.searchParams.get("max_documents"), "2");
        assert.equal(documentsOnly.searchParams.has("max_chunks_per_document"), false);
    });
});

test("rejects invalid test mode limits before calling the API", async (t) => {
    const calls = mockFetch(t, () => Response.json({ data: {} }));

    await assert.rejects(
        () =>
            runBetaImportCreate({
                filePath: "/tmp/book.epub",
                maxDocuments: 0,
                url: BASE_URL,
                token: "secret-token",
            }),
        /--max-documents must be a positive integer/,
    );
    await assert.rejects(
        () =>
            runBetaImportCreate({
                filePath: "/tmp/book.epub",
                maxChunksPerDocument: 1.5,
                url: BASE_URL,
                token: "secret-token",
            }),
        /--max-chunks-per-document must be a positive integer/,
    );
    assert.equal(calls.length, 0);
});

test("rejects an unsupported file before calling the API", async (t) => {
    const calls = mockFetch(t, () => Response.json({ data: {} }));

    await assert.rejects(
        () =>
            runBetaImportCreate({
                filePath: "/tmp/notes.txt",
                url: BASE_URL,
                token: "secret-token",
            }),
        /Only \.epub and \.pdf/,
    );
    assert.equal(calls.length, 0);
});
