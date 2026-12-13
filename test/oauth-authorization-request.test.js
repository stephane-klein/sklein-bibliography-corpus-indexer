import assert from "node:assert/strict";
import test from "node:test";

import {
    buildAuthorizationCodeRedirect,
    buildAuthorizationErrorRedirect,
    parseAuthorizationRequest,
} from "../src/lib/server/oauth/authorization-request.js";
import { mcpResource } from "../src/lib/server/oauth/metadata.js";

const ISSUER = "https://corpus.example.test";
const REDIRECT_URI = "https://chatgpt.com/connector_platform_oauth_redirect";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const CLIENT = {
    id: "mcpc_test",
    redirect_uris: [REDIRECT_URI],
    grant_types: ["authorization_code", "refresh_token"],
};

function params(overrides = {}) {
    const values = {
        response_type: "code",
        client_id: CLIENT.id,
        redirect_uri: REDIRECT_URI,
        code_challenge: CHALLENGE,
        code_challenge_method: "S256",
        scope: "mcp:read",
        state: "state-123",
        resource: mcpResource(ISSUER),
        ...overrides,
    };

    return new URLSearchParams(Object.entries(values).filter(([, value]) => value !== null && value !== undefined));
}

test("accepts a complete authorization request", () => {
    const result = parseAuthorizationRequest({ searchParams: params(), client: CLIENT, issuer: ISSUER });

    assert.equal(result.ok, true);
    assert.equal(result.request.clientId, CLIENT.id);
    assert.equal(result.request.redirectUri, REDIRECT_URI);
    assert.deepEqual(result.request.scopes, ["mcp:read"]);
    assert.equal(result.request.resource, mcpResource(ISSUER));
    assert.equal(result.request.state, "state-123");
    assert.equal(result.request.forceConsent, false);
});

test("adds mcp:read when only offline_access is requested", () => {
    const result = parseAuthorizationRequest({
        searchParams: params({ scope: "offline_access" }),
        client: CLIENT,
        issuer: ISSUER,
    });

    assert.deepEqual(result.request.scopes, ["mcp:read", "offline_access"]);
});

test("defaults the resource when it is absent", () => {
    const result = parseAuthorizationRequest({
        searchParams: params({ resource: null }),
        client: CLIENT,
        issuer: ISSUER,
    });

    assert.equal(result.request.resource, mcpResource(ISSUER));
});

test("honours prompt=consent", () => {
    const result = parseAuthorizationRequest({
        searchParams: params({ prompt: "consent" }),
        client: CLIENT,
        issuer: ISSUER,
    });

    assert.equal(result.request.forceConsent, true);
});

test("does not redirect an unregistered redirect URI", () => {
    const result = parseAuthorizationRequest({
        searchParams: params({ redirect_uri: "https://evil.example/callback" }),
        client: CLIENT,
        issuer: ISSUER,
    });

    assert.equal(result.ok, false);
    assert.equal(result.noRedirect, true);
});

test("rejects an unsupported response type with a redirect", () => {
    const result = parseAuthorizationRequest({
        searchParams: params({ response_type: "token" }),
        client: CLIENT,
        issuer: ISSUER,
    });

    assert.equal(result.ok, false);
    assert.equal(result.error, "unsupported_response_type");
    assert.equal(result.redirectUri, REDIRECT_URI);
    assert.equal(result.state, "state-123");
});

test("requires an S256 challenge", () => {
    const result = parseAuthorizationRequest({
        searchParams: params({ code_challenge_method: "plain" }),
        client: CLIENT,
        issuer: ISSUER,
    });

    assert.equal(result.ok, false);
    assert.equal(result.error, "invalid_request");
});

test("rejects an unknown scope", () => {
    const result = parseAuthorizationRequest({
        searchParams: params({ scope: "mcp:write" }),
        client: CLIENT,
        issuer: ISSUER,
    });

    assert.equal(result.ok, false);
    assert.equal(result.error, "invalid_scope");
});

test("rejects another resource", () => {
    const result = parseAuthorizationRequest({
        searchParams: params({ resource: "https://other.example/mcp" }),
        client: CLIENT,
        issuer: ISSUER,
    });

    assert.equal(result.ok, false);
    assert.equal(result.error, "invalid_target");
});

test("rejects an oversized state without echoing it", () => {
    const result = parseAuthorizationRequest({
        searchParams: params({ state: "x".repeat(2049) }),
        client: CLIENT,
        issuer: ISSUER,
    });

    assert.equal(result.ok, false);
    assert.equal(result.error, "invalid_request");
    assert.equal(result.state, null);
});

test("builds the success redirect with iss", () => {
    const url = new URL(
        buildAuthorizationCodeRedirect({
            redirectUri: REDIRECT_URI,
            code: "code-1",
            state: "state-123",
            issuer: ISSUER,
        }),
    );

    assert.equal(url.searchParams.get("code"), "code-1");
    assert.equal(url.searchParams.get("state"), "state-123");
    assert.equal(url.searchParams.get("iss"), ISSUER);
});

test("builds the error redirect with iss", () => {
    const url = new URL(
        buildAuthorizationErrorRedirect({
            redirectUri: REDIRECT_URI,
            error: "access_denied",
            description: "Denied",
            state: "state-123",
            issuer: ISSUER,
        }),
    );

    assert.equal(url.searchParams.get("error"), "access_denied");
    assert.equal(url.searchParams.get("error_description"), "Denied");
    assert.equal(url.searchParams.get("state"), "state-123");
    assert.equal(url.searchParams.get("iss"), ISSUER);
});
