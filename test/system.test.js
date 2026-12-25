import assert from "node:assert/strict";
import test from "node:test";

import { GENERATED_ERROR_MESSAGE } from "../src/lib/server/error-generation.js";
import { actions, load } from "../src/routes/(private)/admin/system/+page.server.js";

const ADMIN_LOCALS = { user: { id: "admin-1", is_admin: true } };
const ADMIN_TOKEN = "a".repeat(32);

function apiEvent(token) {
    return {
        request: new Request("http://localhost/api/v1/admin/generate-error", {
            method: "POST",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        }),
        url: new URL("http://localhost/api/v1/admin/generate-error"),
    };
}

test("the system page requires an administrator session", async () => {
    for (const locals of [{}, { user: { id: "user-1", is_admin: false } }]) {
        await assert.rejects(
            () => load({ locals }),
            (error) => error?.status === 403,
        );
    }
});

test("the system page reports whether error tracking is configured", async () => {
    const previous = process.env.PUBLIC_RUSTRAK_DSN;

    try {
        delete process.env.PUBLIC_RUSTRAK_DSN;
        assert.deepEqual(await load({ locals: ADMIN_LOCALS }), { errorTrackingConfigured: false });

        process.env.PUBLIC_RUSTRAK_DSN = "http://0123456789abcdef0123456789abcdef@127.0.0.1:18080/1";
        assert.deepEqual(await load({ locals: ADMIN_LOCALS }), { errorTrackingConfigured: true });
    } finally {
        if (previous === undefined) {
            delete process.env.PUBLIC_RUSTRAK_DSN;
        } else {
            process.env.PUBLIC_RUSTRAK_DSN = previous;
        }
    }
});

test("the system page error action refuses a non-administrator", async () => {
    const result = await actions.generateError({ locals: {} });

    assert.equal(result.status, 403);
    assert.equal(result.data.errorKey, "forbidden");
});

test("the system page error action throws the generated error", async () => {
    await assert.rejects(() => actions.generateError({ locals: ADMIN_LOCALS }), {
        message: GENERATED_ERROR_MESSAGE,
    });
});

test("the admin generate-error API refuses a missing token", async () => {
    process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN = ADMIN_TOKEN;
    const { POST } = await import("../src/routes/(api)/api/v1/admin/generate-error/+server.js");

    const response = await POST(apiEvent(null));

    assert.equal(response.status, 401);
});

test("the admin generate-error API throws the generated error", async () => {
    process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN = ADMIN_TOKEN;
    const { POST } = await import("../src/routes/(api)/api/v1/admin/generate-error/+server.js");

    await assert.rejects(() => POST(apiEvent(ADMIN_TOKEN)), {
        message: GENERATED_ERROR_MESSAGE,
    });
});
