import assert from "node:assert/strict";
import test from "node:test";

import { runBetaImportPauseNow } from "../src/beta-import-pause-now.js";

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

test("requests an immediate pause and posts to pause-now", async (t) => {
    const calls = mockFetch(t, () =>
        Response.json({ data: { ok: true, state: "running", pause_now_requested: true, has_running_stage: true } }),
    );

    const result = await runBetaImportPauseNow({
        id: "42",
        url: "https://example.test",
        token: "secret-token",
    });

    assert.equal(calls[0].url, "https://example.test/api/v1/admin/imports/42/pause-now");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(result.pause_now_requested, true);
});
