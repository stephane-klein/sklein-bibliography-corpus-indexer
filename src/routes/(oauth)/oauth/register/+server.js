import { nanoid } from "nanoid";

import { hashToken } from "#lib/server/auth/index.js";
import { logger } from "#lib/server/logger.js";

import { buildClientRegistrationResponse, validateClientRegistration } from "#lib/server/oauth/client-registration.js";
import {
    CLIENT_ID_PREFIX,
    CLIENT_REGISTRATION_LIMIT,
    CLIENT_REGISTRATION_WINDOW_MS,
    CLIENT_SECRET_PREFIX,
    MAX_CLIENTS,
} from "#lib/server/oauth/config.js";
import { jsonResponse, oauthError, readJson, safeClientAddress } from "#lib/server/oauth/http.js";
import { isRateLimited } from "#lib/server/oauth/rate-limit.js";
import { countOAuthClients, createOAuthClient } from "#lib/server/oauth/store.js";

export const trailingSlash = "never";

export async function POST(event) {
    try {
        return await handleRegistration(event);
    } catch (err) {
        logger.error({ err }, "OAuth client registration failed");
        return oauthError(500, "server_error", "The client registration failed.");
    }
}

async function handleRegistration({ request, getClientAddress }) {
    const ip = safeClientAddress(getClientAddress);

    if (
        isRateLimited(`oauth-register:${ip}`, {
            limit: CLIENT_REGISTRATION_LIMIT,
            windowMs: CLIENT_REGISTRATION_WINDOW_MS,
        })
    ) {
        return oauthError(429, "temporarily_unavailable", "Too many client registrations. Try again later.");
    }

    const bodyResult = await readJson(request);

    if (!bodyResult.ok) {
        return oauthError(400, "invalid_client_metadata", "The request body must be a JSON object.");
    }

    const validation = validateClientRegistration(bodyResult.body);

    if (!validation.ok) {
        return oauthError(400, "invalid_client_metadata", validation.description);
    }

    if ((await countOAuthClients()) >= MAX_CLIENTS) {
        return oauthError(503, "temporarily_unavailable", "Client registration is temporarily full.");
    }

    const { registration } = validation;
    const clientId = `${CLIENT_ID_PREFIX}${nanoid(32)}`;
    const rawSecret = registration.tokenEndpointAuthMethod === "none" ? null : `${CLIENT_SECRET_PREFIX}${nanoid(48)}`;
    const client = await createOAuthClient({
        id: clientId,
        name: registration.name,
        redirectUris: registration.redirectUris,
        tokenEndpointAuthMethod: registration.tokenEndpointAuthMethod,
        clientSecretHash: rawSecret ? await hashToken(rawSecret) : null,
        grantTypes: registration.grantTypes,
    });

    return jsonResponse(buildClientRegistrationResponse({ client, rawSecret }), { status: 201 });
}
