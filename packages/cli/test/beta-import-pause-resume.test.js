import assert from "node:assert/strict";
import test from "node:test";

import { runBetaImportPause } from "../src/beta-import-pause.js";
import { runBetaImportResume } from "../src/beta-import-resume.js";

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

test("requests a pause before a stage", async (t) => {
    const calls = mockFetch(t, () =>
        Response.json({ data: { ok: true, state: "running", pause_at_stage: "markdown" } }),
    );

    const result = await runBetaImportPause({
        id: "42",
        stage: "markdown",
        url: "https://example.test",
        token: "secret-token",
    });

    assert.equal(calls[0].url, "https://example.test/api/v1/admin/imports/42/pause");
    assert.equal(calls[0].options.method, "POST");
    assert.deepEqual(JSON.parse(calls[0].options.body), { stage: "markdown" });
    assert.equal(result.pause_at_stage, "markdown");
});

test("resumes a paused import", async (t) => {
    const calls = mockFetch(t, () =>
        Response.json({ data: { ok: true, resumed: true, state: "pending", next_stage: "markdown", job_id: "9" } }),
    );

    const result = await runBetaImportResume({
        id: "42",
        url: "https://example.test",
        token: "secret-token",
    });

    assert.equal(calls[0].url, "https://example.test/api/v1/admin/imports/42/resume");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(result.resumed, true);
    assert.equal(result.next_stage, "markdown");
});
