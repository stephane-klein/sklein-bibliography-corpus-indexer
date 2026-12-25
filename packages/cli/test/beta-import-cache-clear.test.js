import assert from "node:assert/strict";
import test from "node:test";

import { runBetaImportCacheClear } from "../src/beta-import-cache-clear.js";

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

test("clears an import cache with file, LLM and dry-run options", async (t) => {
    const calls = mockFetch(t, () =>
        Response.json({
            data: {
                ok: true,
                import_id: "42",
                stage: "markdown_clean",
                file: "01.md",
                llm: true,
                dry_run: true,
                matched_objects: 3,
                deleted_objects: 0,
                matched_llm_entries: 2,
                deleted_llm_entries: 0,
            },
        }),
    );

    const result = await runBetaImportCacheClear({
        id: "42",
        stage: "markdown_clean",
        file: "01.md",
        llm: true,
        dryRun: true,
        url: "https://example.test",
        token: "secret-token",
    });

    assert.equal(calls[0].url, "https://example.test/api/v1/admin/imports/42/cache/clear");
    assert.equal(calls[0].options.method, "POST");
    assert.deepEqual(JSON.parse(calls[0].options.body), {
        stage: "markdown_clean",
        file: "01.md",
        llm: true,
        dry_run: true,
    });
    assert.equal(result.matched_objects, 3);
    assert.equal(result.dry_run, true);
});

test("clears the cache of every stage of an import", async (t) => {
    const calls = mockFetch(t, () =>
        Response.json({
            data: {
                ok: true,
                import_id: "42",
                stage: null,
                all: true,
                file: null,
                llm: false,
                dry_run: false,
                matched_objects: 10,
                deleted_objects: 10,
                matched_llm_entries: 0,
                deleted_llm_entries: 0,
            },
        }),
    );

    const result = await runBetaImportCacheClear({
        id: "42",
        all: true,
        url: "https://example.test",
        token: "secret-token",
    });

    assert.equal(calls[0].url, "https://example.test/api/v1/admin/imports/42/cache/clear");
    assert.deepEqual(JSON.parse(calls[0].options.body), { all: true });
    assert.equal(result.all, true);
    assert.equal(result.deleted_objects, 10);
});

test("cache clear without optional options sends only the stage", async (t) => {
    const calls = mockFetch(t, () =>
        Response.json({
            data: {
                ok: true,
                import_id: "42",
                stage: "markdown_clean",
                file: null,
                llm: false,
                dry_run: false,
                matched_objects: 0,
                deleted_objects: 0,
                matched_llm_entries: 0,
                deleted_llm_entries: 0,
            },
        }),
    );

    await runBetaImportCacheClear({
        id: "42",
        stage: "markdown_clean",
        url: "https://example.test",
        token: "secret-token",
    });

    assert.deepEqual(JSON.parse(calls[0].options.body), { stage: "markdown_clean" });
});
