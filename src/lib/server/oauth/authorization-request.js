import { MAX_STATE_CHARS } from "./config.js";
import { isValidCodeChallenge } from "./pkce.js";
import { mcpResource, sameResource } from "./metadata.js";
import { parseScopes } from "./scopes.js";

function redirectError({ redirectUri, error, description, state, issuer }) {
    return {
        ok: false,
        redirectUri,
        error,
        description,
        state,
        issuer,
    };
}

export function parseAuthorizationRequest({ searchParams, client, issuer }) {
    const redirectUri = searchParams.get("redirect_uri");
    const state = searchParams.get("state");

    if (!redirectUri || !Array.isArray(client.redirect_uris) || !client.redirect_uris.includes(redirectUri)) {
        return {
            ok: false,
            noRedirect: true,
            description: "The redirect_uri is missing or is not registered for this client.",
        };
    }

    const responseType = searchParams.get("response_type");

    if (responseType !== "code") {
        return redirectError({
            redirectUri,
            error: "unsupported_response_type",
            description: "Only response_type=code is supported.",
            state,
            issuer,
        });
    }

    if (typeof state === "string" && state.length > MAX_STATE_CHARS) {
        return redirectError({
            redirectUri,
            error: "invalid_request",
            description: "The state parameter is too long.",
            state: null,
            issuer,
        });
    }

    const codeChallenge = searchParams.get("code_challenge");
    const codeChallengeMethod = searchParams.get("code_challenge_method");

    if (codeChallengeMethod !== "S256" || !isValidCodeChallenge(codeChallenge)) {
        return redirectError({
            redirectUri,
            error: "invalid_request",
            description: "A valid S256 code_challenge is required.",
            state,
            issuer,
        });
    }

    const scopeResult = parseScopes(searchParams.get("scope"));

    if (scopeResult.error) {
        return redirectError({
            redirectUri,
            error: "invalid_scope",
            description: "The requested scope is not supported.",
            state,
            issuer,
        });
    }

    const canonicalResource = mcpResource(issuer);
    const requestedResource = searchParams.get("resource");

    if (requestedResource !== null && !sameResource(requestedResource, canonicalResource)) {
        return redirectError({
            redirectUri,
            error: "invalid_target",
            description: "The resource parameter does not identify this MCP server.",
            state,
            issuer,
        });
    }

    return {
        ok: true,
        request: {
            responseType,
            clientId: client.id,
            redirectUri,
            codeChallenge,
            codeChallengeMethod,
            scopes: scopeResult.scopes,
            resource: canonicalResource,
            state,
            forceConsent: searchParams.get("prompt") === "consent",
        },
    };
}

export function buildAuthorizationRedirect(redirectUri, values) {
    const url = new URL(redirectUri);

    for (const [key, value] of Object.entries(values)) {
        if (value !== null && value !== undefined) {
            url.searchParams.set(key, value);
        }
    }

    return url.toString();
}

export function buildAuthorizationErrorRedirect({ redirectUri, error, description, state, issuer }) {
    return buildAuthorizationRedirect(redirectUri, {
        error,
        error_description: description,
        state,
        iss: issuer,
    });
}

export function buildAuthorizationCodeRedirect({ redirectUri, code, state, issuer }) {
    return buildAuthorizationRedirect(redirectUri, {
        code,
        state,
        iss: issuer,
    });
}
