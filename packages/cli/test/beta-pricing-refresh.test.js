import assert from "node:assert/strict";
import test from "node:test";

import { runBetaPricingRefresh } from "../src/beta-pricing-refresh.js";

const URL = "https://example.test";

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

test("queues the model price refresh job", async (t) => {
    const calls = mockFetch(t, () => Response.json({ data: { jobId: "42" } }));

    const result = await runBetaPricingRefresh({ url: URL, token: "secret-token" });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${URL}/api/v1/admin/model-prices/refresh`);
    assert.equal(calls[0].options.method, "POST");
    assert.deepEqual(calls[0].options.headers, {
        Authorization: "Bearer secret-token",
        Accept: "application/json",
        "Content-Type": "application/json",
    });
    assert.equal(calls[0].options.body, "{}");
    assert.deepEqual(result, { jobId: "42" });
});

test("surfaces the server detail when the request is rejected", async (t) => {
    mockFetch(t, () => Response.json({ detail: "Admin token required" }, { status: 401 }));

    await assert.rejects(() => runBetaPricingRefresh({ url: URL, token: "secret-token" }), /Admin token required/);
});
