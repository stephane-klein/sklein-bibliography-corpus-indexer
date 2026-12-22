import assert from "node:assert/strict";
import test from "node:test";

import { runBetaImportConfirm } from "../src/beta-import-confirm.js";

test("confirms a slug conflict through the admin endpoint", async (t) => {
    const calls = [];
    const originalFetch = globalThis.fetch;

    t.after(() => {
        globalThis.fetch = originalFetch;
    });

    globalThis.fetch = async (url, options) => {
        calls.push({ url, options });

        return Response.json({
            data: { ok: true, confirmed: true, state: "pending", next_stage: "markdown", job_id: "9" },
        });
    };

    const result = await runBetaImportConfirm({
        id: "42",
        url: "https://example.test",
        token: "secret-token",
    });

    assert.equal(calls[0].url, "https://example.test/api/v1/admin/imports/42/confirm");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(result.confirmed, true);
    assert.equal(result.next_stage, "markdown");
});
