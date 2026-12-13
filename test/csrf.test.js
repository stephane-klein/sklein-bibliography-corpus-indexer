import assert from "node:assert/strict";
import test from "node:test";

import { isCsrfForbidden, isFormContentType } from "../src/lib/server/csrf.js";

const APP_ORIGIN = "https://corpus.example.test";

function check(overrides = {}) {
    return isCsrfForbidden({
        method: "POST",
        contentType: "application/x-www-form-urlencoded",
        origin: APP_ORIGIN,
        appOrigin: APP_ORIGIN,
        pathname: "/consent",
        ...overrides,
    });
}

test("allows a same-origin form submission", () => {
    assert.equal(check(), false);
});

test("rejects a cross-origin form submission", () => {
    assert.equal(check({ origin: "https://evil.example" }), true);
});

test("rejects a form submission without an Origin header", () => {
    assert.equal(check({ origin: null }), true);
});

test("allows JSON without an Origin header", () => {
    assert.equal(check({ contentType: "application/json", origin: null, pathname: "/api/v1/admin/users" }), false);
});

test("treats a missing content type as a form", () => {
    assert.equal(isFormContentType(null), true);
    assert.equal(check({ contentType: null, origin: null }), true);
});

test("exempts the OAuth protocol endpoints", () => {
    for (const pathname of ["/oauth/token", "/oauth/register", "/oauth/revoke"]) {
        assert.equal(check({ pathname, origin: null }), false);
    }
});

test("exempts the MCP endpoint with and without a trailing slash", () => {
    assert.equal(check({ pathname: "/mcp/readonly", origin: null }), false);
    assert.equal(check({ pathname: "/mcp/readonly/", origin: null }), false);
});

test("allows non-mutating methods", () => {
    assert.equal(check({ method: "GET", origin: null }), false);
});
