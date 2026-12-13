import assert from "node:assert/strict";
import test from "node:test";

import {
    buildAuthorizationServerMetadata,
    buildProtectedResourceMetadata,
    buildWwwAuthenticate,
    mcpResource,
    protectedResourceMetadataUrl,
    sameResource,
} from "../src/lib/server/oauth/metadata.js";

const ISSUER = "https://corpus.example.test";

test("builds the protected resource metadata", () => {
    const metadata = buildProtectedResourceMetadata(ISSUER);

    assert.equal(metadata.resource, `${ISSUER}/mcp/readonly/`);
    assert.deepEqual(metadata.authorization_servers, [ISSUER]);
    assert.deepEqual(metadata.scopes_supported, ["mcp:read"]);
    assert.deepEqual(metadata.bearer_methods_supported, ["header"]);
    assert.equal(metadata.resource_documentation, `${ISSUER}/mcp/`);
});

test("builds the authorization server metadata with DCR and issuer identification", () => {
    const metadata = buildAuthorizationServerMetadata(ISSUER);

    assert.equal(metadata.issuer, ISSUER);
    assert.equal(metadata.authorization_response_iss_parameter_supported, true);
    assert.equal(metadata.authorization_endpoint, `${ISSUER}/oauth/authorize`);
    assert.equal(metadata.token_endpoint, `${ISSUER}/oauth/token`);
    assert.equal(metadata.registration_endpoint, `${ISSUER}/oauth/register`);
    assert.equal(metadata.revocation_endpoint, `${ISSUER}/oauth/revoke`);
    assert.deepEqual(metadata.response_types_supported, ["code"]);
    assert.deepEqual(metadata.grant_types_supported, ["authorization_code", "refresh_token"]);
    assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
    assert.deepEqual(metadata.token_endpoint_auth_methods_supported, [
        "none",
        "client_secret_basic",
        "client_secret_post",
    ]);
    assert.deepEqual(metadata.scopes_supported, ["mcp:read", "offline_access"]);
    assert.equal("client_id_metadata_document_supported" in metadata, false);
});

test("builds the WWW-Authenticate challenge", () => {
    assert.equal(
        buildWwwAuthenticate(ISSUER),
        `Bearer scope="mcp:read", resource_metadata="${protectedResourceMetadataUrl(ISSUER)}"`,
    );

    assert.equal(
        buildWwwAuthenticate(ISSUER, { error: "invalid_token" }),
        `Bearer error="invalid_token", scope="mcp:read", resource_metadata="${protectedResourceMetadataUrl(ISSUER)}"`,
    );
});

test("compares resource identifiers with and without a trailing slash", () => {
    assert.equal(sameResource(`${ISSUER}/mcp/readonly`, mcpResource(ISSUER)), true);
    assert.equal(sameResource(`${ISSUER}/mcp/readonly/`, mcpResource(ISSUER)), true);
    assert.equal(sameResource(`${ISSUER}/mcp/other`, mcpResource(ISSUER)), false);
    assert.equal(sameResource(`${ISSUER}/mcp/readonly?x=1`, mcpResource(ISSUER)), false);
    assert.equal(sameResource("not a URL", mcpResource(ISSUER)), false);
});
