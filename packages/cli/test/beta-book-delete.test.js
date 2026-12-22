import assert from "node:assert/strict";
import test from "node:test";

import { runBetaBookDelete } from "../src/beta-book-delete.js";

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

test("deletes an imported book by its root nanoid", async (t) => {
    const calls = mockFetch(t, () =>
        Response.json({
            data: {
                ok: true,
                nanoid: "abc1234567",
                root_slug: "abc1234567-a-book",
                import_id: "42",
                deleted_nodes: 8,
                deleted_chunks: 20,
                deleted_source_files: 1,
            },
        }),
    );

    const result = await runBetaBookDelete({
        nanoid: "abc1234567",
        url: "https://example.test",
        token: "secret-token",
    });

    assert.equal(calls[0].url, "https://example.test/api/v1/admin/imports/books/abc1234567");
    assert.equal(calls[0].options.method, "DELETE");
    assert.equal(result.nanoid, "abc1234567");
    assert.equal(result.deleted_nodes, 8);
});

test("rejects an invalid book nanoid before calling the API", async () => {
    await assert.rejects(
        () => runBetaBookDelete({ nanoid: "not-a-nanoid", url: "https://example.test", token: "x" }),
        /10 lowercase base36/,
    );
});
