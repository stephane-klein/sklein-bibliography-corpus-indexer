import assert from "node:assert/strict";
import test from "node:test";

import { runBetaImportCancel } from "../src/beta-import-cancel.js";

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

test("requests an import cancellation and posts to cancel", async (t) => {
    const calls = mockFetch(t, () =>
        Response.json({
            data: {
                ok: true,
                state: "cancelled",
                cancelled_batches: 1,
                stopped_jobs: 2,
                skipped_stages: 3,
            },
        }),
    );

    const result = await runBetaImportCancel({
        id: "42",
        url: "https://example.test",
        token: "secret-token",
    });

    assert.equal(calls[0].url, "https://example.test/api/v1/admin/imports/42/cancel");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(result.state, "cancelled");
});
