import assert from "node:assert/strict";
import test from "node:test";

import { mcpResource } from "../src/lib/server/oauth/metadata.js";
import { codeChallengeForVerifier } from "../src/lib/server/oauth/pkce.js";
import { planAuthorizationCodeExchange, planRefreshTokenRotation } from "../src/lib/server/oauth/token-plan.js";

const NOW = new Date("2026-12-11T12:00:00Z");
const ISSUER = "https://corpus.example.test";
const RESOURCE = mcpResource(ISSUER);
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const REDIRECT_URI = "https://chatgpt.com/connector_platform_oauth_redirect";

function codeRow(overrides = {}) {
    return {
        used_at: null,
        client_id: "mcpc_1",
        grant_revoked_at: null,
        expires_at: new Date("2026-12-11T12:05:00Z"),
        redirect_uri: REDIRECT_URI,
        resource: RESOURCE,
        code_challenge: codeChallengeForVerifier(VERIFIER),
        ...overrides,
    };
}

test("accepts a valid authorization code exchange", () => {
    const plan = planAuthorizationCodeExchange({
        row: codeRow(),
        clientId: "mcpc_1",
        redirectUri: REDIRECT_URI,
        codeVerifier: VERIFIER,
        resource: RESOURCE,
        now: NOW,
    });

    assert.deepEqual(plan, { ok: true });
});

test("rejects a code that was already used", () => {
    const plan = planAuthorizationCodeExchange({
        row: codeRow({ used_at: new Date("2026-12-11T11:59:00Z") }),
        clientId: "mcpc_1",
        redirectUri: REDIRECT_URI,
        codeVerifier: VERIFIER,
        resource: RESOURCE,
        now: NOW,
    });

    assert.equal(plan.error, "invalid_grant");
});

test("rejects an expired code", () => {
    const plan = planAuthorizationCodeExchange({
        row: codeRow({ expires_at: new Date("2026-12-11T11:59:00Z") }),
        clientId: "mcpc_1",
        redirectUri: REDIRECT_URI,
        codeVerifier: VERIFIER,
        resource: RESOURCE,
        now: NOW,
    });

    assert.equal(plan.error, "invalid_grant");
});

test("rejects a code bound to another client, redirect URI or resource", () => {
    const wrongClient = planAuthorizationCodeExchange({
        row: codeRow(),
        clientId: "mcpc_2",
        redirectUri: REDIRECT_URI,
        codeVerifier: VERIFIER,
        resource: RESOURCE,
        now: NOW,
    });
    assert.equal(wrongClient.error, "invalid_grant");

    const wrongRedirect = planAuthorizationCodeExchange({
        row: codeRow(),
        clientId: "mcpc_1",
        redirectUri: "https://chatgpt.com/other",
        codeVerifier: VERIFIER,
        resource: RESOURCE,
        now: NOW,
    });
    assert.equal(wrongRedirect.error, "invalid_grant");

    const wrongResource = planAuthorizationCodeExchange({
        row: codeRow(),
        clientId: "mcpc_1",
        redirectUri: REDIRECT_URI,
        codeVerifier: VERIFIER,
        resource: "https://other.example/mcp",
        now: NOW,
    });
    assert.equal(wrongResource.error, "invalid_target");
});

test("rejects a wrong PKCE verifier", () => {
    const plan = planAuthorizationCodeExchange({
        row: codeRow(),
        clientId: "mcpc_1",
        redirectUri: REDIRECT_URI,
        codeVerifier: `${VERIFIER}x`,
        resource: RESOURCE,
        now: NOW,
    });

    assert.equal(plan.error, "invalid_grant");
});

function refreshRow(overrides = {}) {
    return {
        client_id: "mcpc_1",
        grant_revoked_at: null,
        revoked_at: null,
        expires_at: new Date("2027-01-10T12:00:00Z"),
        rotated_at: null,
        resource: RESOURCE,
        scopes: ["mcp:read", "offline_access"],
        ...overrides,
    };
}

test("accepts a valid refresh token", () => {
    const plan = planRefreshTokenRotation({
        row: refreshRow(),
        clientId: "mcpc_1",
        requestedScopes: null,
        resource: RESOURCE,
        now: NOW,
    });

    assert.equal(plan.ok, true);
    assert.deepEqual(plan.scopes, ["mcp:read", "offline_access"]);
});

test("narrows the scopes on refresh", () => {
    const plan = planRefreshTokenRotation({
        row: refreshRow(),
        clientId: "mcpc_1",
        requestedScopes: ["mcp:read"],
        resource: RESOURCE,
        now: NOW,
    });

    assert.deepEqual(plan.scopes, ["mcp:read"]);
});

test("rejects a scope that was not granted", () => {
    const plan = planRefreshTokenRotation({
        row: refreshRow({ scopes: ["mcp:read"] }),
        clientId: "mcpc_1",
        requestedScopes: ["mcp:read", "offline_access"],
        resource: RESOURCE,
        now: NOW,
    });

    assert.equal(plan.error, "invalid_scope");
});

test("detects refresh token reuse and asks to revoke the grant", () => {
    const plan = planRefreshTokenRotation({
        row: refreshRow({ rotated_at: new Date("2026-12-11T11:00:00Z") }),
        clientId: "mcpc_1",
        requestedScopes: null,
        resource: RESOURCE,
        now: NOW,
    });

    assert.equal(plan.error, "invalid_grant");
    assert.equal(plan.revokeGrant, true);
});

test("rejects an expired or revoked refresh token", () => {
    const expired = planRefreshTokenRotation({
        row: refreshRow({ expires_at: new Date("2026-12-11T11:00:00Z") }),
        clientId: "mcpc_1",
        requestedScopes: null,
        resource: RESOURCE,
        now: NOW,
    });
    assert.equal(expired.error, "invalid_grant");

    const revoked = planRefreshTokenRotation({
        row: refreshRow({ revoked_at: new Date("2026-12-11T11:00:00Z") }),
        clientId: "mcpc_1",
        requestedScopes: null,
        resource: RESOURCE,
        now: NOW,
    });
    assert.equal(revoked.error, "invalid_grant");
});
