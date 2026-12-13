import { getAppOrigin } from "#lib/server/app-origin.js";

import { MCP_RESOURCE_PATH, MCP_SCOPE, OFFLINE_ACCESS_SCOPE } from "./config.js";

// The issuer is the public origin of the site. It must match exactly the value
// announced in the protected resource metadata and the `iss` parameter of every
// authorization response.
export function oauthIssuer(env = process.env) {
    return getAppOrigin(env);
}

export function mcpResource(issuer) {
    return `${issuer}${MCP_RESOURCE_PATH}`;
}

export function protectedResourceMetadataUrl(issuer) {
    return `${issuer}/.well-known/oauth-protected-resource/mcp/readonly`;
}

export function buildProtectedResourceMetadata(issuer) {
    return {
        resource: mcpResource(issuer),
        authorization_servers: [issuer],
        scopes_supported: [MCP_SCOPE],
        bearer_methods_supported: ["header"],
        resource_name: "Bibliography corpus",
        resource_documentation: `${issuer}/mcp/`,
    };
}

export function buildAuthorizationServerMetadata(issuer) {
    return {
        issuer,
        authorization_response_iss_parameter_supported: true,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: `${issuer}/oauth/token`,
        registration_endpoint: `${issuer}/oauth/register`,
        revocation_endpoint: `${issuer}/oauth/revoke`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
        revocation_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
        scopes_supported: [MCP_SCOPE, OFFLINE_ACCESS_SCOPE],
        service_documentation: `${issuer}/mcp/`,
    };
}

// RFC 6750 and RFC 9728 challenge. `error` is omitted for a request that carried
// no token, so a client starts the discovery flow instead of treating the
// response as a failed refresh.
export function buildWwwAuthenticate(issuer, { error = null, scope = MCP_SCOPE } = {}) {
    const parts = [];

    if (error) {
        parts.push(`error="${error}"`);
    }

    if (scope) {
        parts.push(`scope="${scope}"`);
    }

    parts.push(`resource_metadata="${protectedResourceMetadataUrl(issuer)}"`);

    return `Bearer ${parts.join(", ")}`;
}

export function normalizeResource(value) {
    if (typeof value !== "string" || value.trim() === "") {
        return null;
    }

    try {
        const url = new URL(value.trim());

        if (url.search || url.hash || url.username || url.password) {
            return null;
        }

        return `${url.origin}${url.pathname.replace(/\/+$/u, "")}`;
    } catch {
        return null;
    }
}

export function sameResource(left, right) {
    const normalizedLeft = normalizeResource(left);
    const normalizedRight = normalizeResource(right);

    return normalizedLeft !== null && normalizedLeft === normalizedRight;
}
