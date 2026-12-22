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
