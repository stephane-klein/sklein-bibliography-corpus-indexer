import assert from "node:assert/strict";
import test from "node:test";

import {
    buildClientRegistrationResponse,
    validateClientRegistration,
} from "../src/lib/server/oauth/client-registration.js";

const REDIRECT_URI = "https://chatgpt.com/connector_platform_oauth_redirect";

test("accepts a public client", () => {
    const result = validateClientRegistration({
        client_name: "ChatGPT",
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: "none",
    });

    assert.equal(result.ok, true);
    assert.equal(result.registration.name, "ChatGPT");
    assert.deepEqual(result.registration.redirectUris, [REDIRECT_URI]);
    assert.equal(result.registration.tokenEndpointAuthMethod, "none");
    assert.deepEqual(result.registration.grantTypes, ["authorization_code", "refresh_token"]);
    assert.equal(result.registration.requiresRefreshToken, true);
});

test("defaults to a confidential client", () => {
    const result = validateClientRegistration({ redirect_uris: [REDIRECT_URI] });

    assert.equal(result.ok, true);
    assert.equal(result.registration.tokenEndpointAuthMethod, "client_secret_basic");
});

test("accepts localhost over HTTP", () => {
    const result = validateClientRegistration({
        redirect_uris: ["http://localhost:6274/oauth/callback"],
        token_endpoint_auth_method: "none",
    });

    assert.equal(result.ok, true);
});

test("rejects plain HTTP outside localhost", () => {
    const result = validateClientRegistration({
        redirect_uris: ["http://evil.example/callback"],
        token_endpoint_auth_method: "none",
    });

    assert.equal(result.ok, false);
});

test("rejects a redirect URI with a fragment", () => {
    const result = validateClientRegistration({
        redirect_uris: [`${REDIRECT_URI}#fragment`],
        token_endpoint_auth_method: "none",
    });

    assert.equal(result.ok, false);
});

test("rejects an unknown authentication method", () => {
    const result = validateClientRegistration({
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: "private_key_jwt",
    });

    assert.equal(result.ok, false);
});

test("rejects a grant list without authorization_code", () => {
    const result = validateClientRegistration({
        redirect_uris: [REDIRECT_URI],
        grant_types: ["refresh_token"],
    });

    assert.equal(result.ok, false);
});

test("falls back to a neutral client name and strips control characters", () => {
    const anonymous = validateClientRegistration({
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: "none",
    });

    assert.equal(anonymous.registration.name, "MCP client");

    const controlled = validateClientRegistration({
        client_name: "Chat\u0000GPT",
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: "none",
    });

    assert.equal(controlled.registration.name, "ChatGPT");
});

test("builds the registration response without a secret for a public client", () => {
    const response = buildClientRegistrationResponse({
        client: {
            id: "mcpc_1",
            name: "ChatGPT",
            redirect_uris: [REDIRECT_URI],
            grant_types: ["authorization_code", "refresh_token"],
            token_endpoint_auth_method: "none",
            created_at: new Date("2026-12-11T10:00:00Z"),
        },
        rawSecret: null,
    });

    assert.equal(response.client_id, "mcpc_1");
    assert.equal(response.token_endpoint_auth_method, "none");
    assert.equal("client_secret" in response, false);
});

test("builds the registration response with a secret for a confidential client", () => {
    const response = buildClientRegistrationResponse({
        client: {
            id: "mcpc_2",
            name: "Client",
            redirect_uris: [REDIRECT_URI],
            grant_types: ["authorization_code"],
            token_endpoint_auth_method: "client_secret_basic",
            created_at: new Date("2026-12-11T10:00:00Z"),
        },
        rawSecret: "mcp_cs_secret",
    });

    assert.equal(response.client_secret, "mcp_cs_secret");
    assert.equal(response.client_secret_expires_at, 0);
});
