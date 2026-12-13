import { authenticateOAuthClient, parseClientAuthentication } from "#lib/server/oauth/client-auth.js";
import { REVOCATION_ENDPOINT_LIMIT, REVOCATION_ENDPOINT_WINDOW_MS } from "#lib/server/oauth/config.js";
import { emptyResponse, oauthError, readForm, safeClientAddress } from "#lib/server/oauth/http.js";
import { isRateLimited } from "#lib/server/oauth/rate-limit.js";
import { revokeOAuthToken } from "#lib/server/oauth/store.js";
import { logger } from "#lib/server/logger.js";

export const trailingSlash = "never";

async function handleRevocation({ request, getClientAddress }) {
    const ip = safeClientAddress(getClientAddress);

    if (
        isRateLimited(`oauth-revoke:${ip}`, {
            limit: REVOCATION_ENDPOINT_LIMIT,
            windowMs: REVOCATION_ENDPOINT_WINDOW_MS,
        })
    ) {
        return oauthError(429, "temporarily_unavailable", "Too many revocation requests. Try again later.");
    }

    const body = await readForm(request);

    if (!body) {
        return oauthError(400, "invalid_request", "The request body must be a form.");
    }

    const authentication = parseClientAuthentication({ headers: request.headers, body });
    const usedBasic = authentication.method === "client_secret_basic";

    if (authentication.error) {
        return oauthError(
            401,
            "invalid_client",
            "Client authentication failed.",
            usedBasic ? { "WWW-Authenticate": 'Basic realm="oauth"' } : {},
        );
    }

    const clientResult = await authenticateOAuthClient(authentication);

    if (clientResult.error) {
        return oauthError(
            401,
            "invalid_client",
            "Client authentication failed.",
            usedBasic ? { "WWW-Authenticate": 'Basic realm="oauth"' } : {},
        );
    }

    const token = body.get("token");

    if (token) {
        await revokeOAuthToken({ token, client: clientResult.client });
    }

    // RFC 7009: an unknown or already revoked token is not an error.
    return emptyResponse();
}

export async function POST(event) {
    try {
        return await handleRevocation(event);
    } catch (err) {
        logger.error({ err }, "OAuth token revocation failed");
        return oauthError(500, "server_error", "The revocation request failed.");
    }
}
