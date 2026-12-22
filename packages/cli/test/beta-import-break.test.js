import assert from "node:assert/strict";
import test from "node:test";

import { runBetaImportBreak } from "../src/beta-import-break.js";

test("requests a break on a running import", async (t) => {
    const calls = [];
    const originalFetch = globalThis.fetch;

    t.after(() => {
        globalThis.fetch = originalFetch;
    });

    globalThis.fetch = async (url, options) => {
        calls.push({ url, options });

        return Response.json({
            data: { ok: true, state: "running", break_requested: true, has_running_stage: true },
        });
    };

    const result = await runBetaImportBreak({
        id: "42",
        url: "https://example.test",
        token: "secret-token",
    });

    assert.equal(calls[0].url, "https://example.test/api/v1/admin/imports/42/break");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(result.break_requested, true);
    assert.equal(result.state, "running");
});
