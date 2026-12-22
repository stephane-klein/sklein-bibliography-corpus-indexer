import assert from "node:assert/strict";
import test from "node:test";

import { runBetaImportRerun } from "../src/beta-import-rerun.js";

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

test("reruns an import from a chosen stage", async (t) => {
    const calls = mockFetch(t, () =>
        Response.json({
            data: { ok: true, state: "pending", from_stage: "markdown", next_stage: "markdown", job_id: "9" },
        }),
    );

    const result = await runBetaImportRerun({
        id: "42",
        fromStage: "markdown",
        url: "https://example.test",
        token: "secret-token",
    });

    assert.equal(calls[0].url, "https://example.test/api/v1/admin/imports/42/rerun");
    assert.equal(calls[0].options.method, "POST");
    assert.deepEqual(JSON.parse(calls[0].options.body), { from_stage: "markdown" });
    assert.equal(result.from_stage, "markdown");
    assert.equal(result.next_stage, "markdown");
});

test("rerun without a stage sends an empty body", async (t) => {
    const calls = mockFetch(t, () =>
        Response.json({ data: { ok: true, state: "pending", from_stage: "metadata", next_stage: "metadata" } }),
    );

    await runBetaImportRerun({
        id: "42",
        fromStage: null,
        url: "https://example.test",
        token: "secret-token",
    });

    assert.deepEqual(JSON.parse(calls[0].options.body), {});
});
