import { MAX_CLIENT_NAME_CHARS, MAX_REDIRECT_URI_CHARS, MAX_REDIRECT_URIS } from "./config.js";
import { parseScopes } from "./scopes.js";

const AUTH_METHODS = new Set(["none", "client_secret_basic", "client_secret_post"]);
const GRANT_TYPES = new Set(["authorization_code", "refresh_token"]);
const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function isAllowedRedirectUri(value) {
    if (typeof value !== "string" || value.length === 0 || value.length > MAX_REDIRECT_URI_CHARS) {
        return false;
    }

    let url;

    try {
        url = new URL(value);
    } catch {
        return false;
    }

    if (url.username || url.password || url.hash) {
        return false;
    }

    if (url.protocol === "https:") {
        return true;
    }

    return url.protocol === "http:" && LOCAL_HOSTNAMES.has(url.hostname);
}

function normalizeClientName(value) {
    if (typeof value !== "string") {
        return "MCP client";
    }

    const name = [...value]
        .filter((character) => {
            const codePoint = character.codePointAt(0);

            return codePoint > 0x1f && codePoint !== 0x7f;
        })
        .join("")
        .trim()
        .slice(0, MAX_CLIENT_NAME_CHARS);

    return name === "" ? "MCP client" : name;
}

function normalizeGrantTypes(value) {
    if (value === undefined) {
        return { grantTypes: ["authorization_code", "refresh_token"] };
    }

    if (!Array.isArray(value) || value.length === 0) {
        return { error: "grant_types must be a non-empty array" };
    }

    const unknown = value.filter((grantType) => !GRANT_TYPES.has(grantType));

    if (unknown.length > 0) {
        return { error: "unsupported grant type" };
    }

    const grantTypes = [...new Set(value)];

    if (!grantTypes.includes("authorization_code")) {
        return { error: "authorization_code is required" };
    }

    return { grantTypes };
}

function normalizeResponseTypes(value) {
    if (value === undefined) {
        return { responseTypes: ["code"] };
    }

    if (!Array.isArray(value) || value.some((responseType) => responseType !== "code")) {
        return { error: "only the code response type is supported" };
    }

    return { responseTypes: ["code"] };
}

export function validateClientRegistration(body) {
    if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0) {
        return { ok: false, description: "redirect_uris must be a non-empty array" };
    }

    if (body.redirect_uris.length > MAX_REDIRECT_URIS) {
        return { ok: false, description: `redirect_uris may contain at most ${MAX_REDIRECT_URIS} values` };
    }

    if (!body.redirect_uris.every(isAllowedRedirectUri)) {
        return { ok: false, description: "every redirect URI must be HTTPS, or HTTP on localhost, without a fragment" };
    }

    const redirectUris = [...new Set(body.redirect_uris)];
    const tokenEndpointAuthMethod = body.token_endpoint_auth_method ?? "client_secret_basic";

    if (!AUTH_METHODS.has(tokenEndpointAuthMethod)) {
        return { ok: false, description: "unsupported token_endpoint_auth_method" };
    }

    const grantResult = normalizeGrantTypes(body.grant_types);

    if (grantResult.error) {
        return { ok: false, description: grantResult.error };
    }

    const responseResult = normalizeResponseTypes(body.response_types);

    if (responseResult.error) {
        return { ok: false, description: responseResult.error };
    }

    if (body.scope !== undefined) {
        const scopeResult = parseScopes(body.scope);

        if (scopeResult.error) {
            return { ok: false, description: "unsupported scope" };
        }
    }

    return {
        ok: true,
        registration: {
            name: normalizeClientName(body.client_name),
            redirectUris,
            tokenEndpointAuthMethod,
            grantTypes: grantResult.grantTypes,
            responseTypes: responseResult.responseTypes,
            requiresRefreshToken: grantResult.grantTypes.includes("refresh_token"),
        },
    };
}

export function buildClientRegistrationResponse({ client, rawSecret }) {
    return {
        client_id: client.id,
        client_id_issued_at: Math.floor(new Date(client.created_at).getTime() / 1000),
        client_name: client.name,
        redirect_uris: client.redirect_uris,
        grant_types: client.grant_types,
        response_types: ["code"],
        token_endpoint_auth_method: client.token_endpoint_auth_method,
        ...(rawSecret ? { client_secret: rawSecret, client_secret_expires_at: 0 } : {}),
    };
}
