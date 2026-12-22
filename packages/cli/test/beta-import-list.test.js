import assert from "node:assert/strict";
import test from "node:test";

import { runBetaImportList } from "../src/beta-import-list.js";

test("lists imports with pagination parameters", async (t) => {
    const calls = [];
    const originalFetch = globalThis.fetch;
    const originalLog = console.log;

    t.after(() => {
        globalThis.fetch = originalFetch;
        console.log = originalLog;
    });

    const lines = [];
    console.log = (line) => lines.push(line);

    globalThis.fetch = async (url, options) => {
        calls.push({ url, options });

        return Response.json({
            data: [{ id: "7", state: "pending", source_file_name: "book.pdf", created_at: "2026-12-22T10:00:00Z" }],
            total: 1,
        });
    };

    const result = await runBetaImportList({
        url: "https://example.test",
        token: "secret-token",
        pageSize: 10,
        offset: 5,
    });

    const url = new URL(calls[0].url);
    assert.equal(url.origin + url.pathname, "https://example.test/api/v1/admin/imports");
    assert.equal(url.searchParams.get("page_size"), "10");
    assert.equal(url.searchParams.get("offset"), "5");
    assert.equal(calls[0].options.method, "GET");
    assert.equal(result.total, 1);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /#7 pending book\.pdf \(book\.pdf\)/);
});
