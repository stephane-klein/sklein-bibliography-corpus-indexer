import { authenticateOAuthClient, parseClientAuthentication } from "#lib/server/oauth/client-auth.js";
import { TOKEN_ENDPOINT_LIMIT, TOKEN_ENDPOINT_WINDOW_MS } from "#lib/server/oauth/config.js";
import { jsonResponse, oauthError, readForm, safeClientAddress } from "#lib/server/oauth/http.js";
import { isRateLimited } from "#lib/server/oauth/rate-limit.js";
import { parseScopes, scopeString } from "#lib/server/oauth/scopes.js";
import {
    deleteExpiredOAuthAuthorizationCodes,
    exchangeAuthorizationCode,
    rotateRefreshToken,
} from "#lib/server/oauth/store.js";
import { logger } from "#lib/server/logger.js";

export const trailingSlash = "never";

function tokenResponse(tokens) {
    return {
        access_token: tokens.accessToken,
        token_type: "Bearer",
        expires_in: tokens.expiresIn,
        scope: scopeString(tokens.scopes),
        ...(tokens.refreshToken ? { refresh_token: tokens.refreshToken } : {}),
    };
}

function invalidClientResponse({ usedBasic }) {
    return oauthError(
        401,
        "invalid_client",
        "Client authentication failed.",
        usedBasic ? { "WWW-Authenticate": 'Basic realm="oauth"' } : {},
    );
}

async function handleAuthorizationCode({ body, client }) {
    if (!client.grant_types.includes("authorization_code")) {
        return oauthError(400, "unauthorized_client", "The client may not use the authorization-code grant.");
    }

    const code = body.get("code");
    const redirectUri = body.get("redirect_uri");
    const codeVerifier = body.get("code_verifier");

    if (!code || !redirectUri || !codeVerifier) {
        return oauthError(400, "invalid_request", "code, redirect_uri and code_verifier are required.");
    }

    const result = await exchangeAuthorizationCode({
        code,
        clientId: client.id,
        client,
        redirectUri,
        codeVerifier,
        resource: body.get("resource"),
    });

    if (result.error) {
        return oauthError(400, result.error, "The authorization code could not be exchanged.");
    }

    await deleteExpiredOAuthAuthorizationCodes();

    return jsonResponse(tokenResponse(result.tokens));
}

async function handleRefreshToken({ body, client }) {
    if (!client.grant_types.includes("refresh_token")) {
        return oauthError(400, "unauthorized_client", "The client may not use the refresh-token grant.");
    }

    const refreshToken = body.get("refresh_token");

    if (!refreshToken) {
        return oauthError(400, "invalid_request", "refresh_token is required.");
    }

    const rawScope = body.get("scope");
    let requestedScopes = null;

    if (rawScope !== null) {
        const scopeResult = parseScopes(rawScope);

        if (scopeResult.error) {
            return oauthError(400, "invalid_scope", "The requested scope is not supported.");
        }

        requestedScopes = scopeResult.scopes;
    }

    const result = await rotateRefreshToken({
        refreshToken,
        clientId: client.id,
        client,
        scopes: requestedScopes,
        resource: body.get("resource"),
    });

    if (result.error === "invalid_scope") {
        return oauthError(400, "invalid_scope", "The refresh token cannot be narrowed to that scope.");
    }

    if (result.error) {
        return oauthError(400, result.error, "The refresh token could not be exchanged.");
    }

    return jsonResponse(tokenResponse(result.tokens));
}

async function handleTokenRequest({ request, getClientAddress }) {
    const ip = safeClientAddress(getClientAddress);

    if (
        isRateLimited(`oauth-token:${ip}`, {
            limit: TOKEN_ENDPOINT_LIMIT,
            windowMs: TOKEN_ENDPOINT_WINDOW_MS,
        })
    ) {
        return oauthError(429, "temporarily_unavailable", "Too many token requests. Try again later.");
    }

    const body = await readForm(request);

    if (!body) {
        return oauthError(400, "invalid_request", "The request body must be a form.");
    }

    const authentication = parseClientAuthentication({ headers: request.headers, body });
    const usedBasic = authentication.method === "client_secret_basic";

    if (authentication.error) {
        return invalidClientResponse({ usedBasic });
    }

    const clientResult = await authenticateOAuthClient(authentication);

    if (clientResult.error) {
        return invalidClientResponse({ usedBasic });
    }

    const grantType = body.get("grant_type");

    if (!grantType) {
        return oauthError(400, "invalid_request", "grant_type is required.");
    }

    if (grantType === "authorization_code") {
        return handleAuthorizationCode({ body, client: clientResult.client });
    }

    if (grantType === "refresh_token") {
        return handleRefreshToken({ body, client: clientResult.client });
    }

    return oauthError(400, "unsupported_grant_type", "Only authorization_code and refresh_token are supported.");
}

export async function POST(event) {
    try {
        return await handleTokenRequest(event);
    } catch (err) {
        logger.error({ err }, "OAuth token request failed");
        return oauthError(500, "server_error", "The token request failed.");
    }
}
