import assert from "node:assert/strict";
import test from "node:test";

import { runDeleteCollection } from "../src/delete-collection.js";

const URL = "https://example.test";
const NANOID = "aaaaaaaaaa";

function deleteResult(overrides = {}) {
    return {
        dry_run: false,
        created: 0,
        updated: 0,
        deleted: 1,
        items_added: 0,
        items_removed: 0,
        collections: [],
        ...overrides,
    };
}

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

test("deletes a collection by nanoid", async (t) => {
    const calls = mockFetch(t, () => Response.json({ data: deleteResult() }));

    const result = await runDeleteCollection({ nanoid: NANOID, url: URL, token: "secret-token", dryRun: false });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${URL}/api/v1/admin/collections/sync`);
    assert.equal(calls[0].options.method, "PUT");
    assert.deepEqual(calls[0].options.headers, {
        Authorization: "Bearer secret-token",
        Accept: "application/json",
        "Content-Type": "application/json",
    });
    assert.deepEqual(JSON.parse(calls[0].options.body), {
        delete: [{ nanoid: NANOID }],
        dry_run: false,
    });
    assert.deepEqual(result, deleteResult());
});

test("sends the dry-run flag", async (t) => {
    const calls = mockFetch(t, () => Response.json({ data: deleteResult({ dry_run: true }) }));

    await runDeleteCollection({ nanoid: NANOID, url: URL, token: "secret-token", dryRun: true });

    assert.deepEqual(JSON.parse(calls[0].options.body), {
        delete: [{ nanoid: NANOID }],
        dry_run: true,
    });
});

test("rejects an invalid nanoid before calling the API", async (t) => {
    const calls = mockFetch(t, () => Response.json({ data: deleteResult() }));

    await assert.rejects(
        () => runDeleteCollection({ nanoid: "not-a-nanoid", url: URL, token: "secret-token" }),
        /nanoid must be 10 lowercase base36 characters/,
    );
    assert.equal(calls.length, 0);
});

test("fails when no collection matched the nanoid", async (t) => {
    mockFetch(t, () => Response.json({ data: deleteResult({ deleted: 0 }) }));

    await assert.rejects(
        () => runDeleteCollection({ nanoid: NANOID, url: URL, token: "secret-token" }),
        new RegExp(`No collection with nanoid ${NANOID}; nothing deleted`),
    );
});

test("surfaces the server detail when the request is rejected", async (t) => {
    mockFetch(t, () => Response.json({ detail: "unknown owner email: other@example.com" }, { status: 422 }));

    await assert.rejects(
        () => runDeleteCollection({ nanoid: NANOID, url: URL, token: "secret-token" }),
        /unknown owner email: other@example.com/,
    );
});
