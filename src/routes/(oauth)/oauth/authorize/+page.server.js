import { error, fail, redirect } from "@sveltejs/kit";
import { nanoid } from "nanoid";

import { getAppOrigin } from "#lib/server/app-origin.js";
import { generateId, hashToken } from "#lib/server/auth/index.js";
import { rememberPostLoginReturn } from "#lib/server/auth/post-login-return.js";
import {
    buildAuthorizationCodeRedirect,
    buildAuthorizationErrorRedirect,
    parseAuthorizationRequest,
} from "#lib/server/oauth/authorization-request.js";
import { AUTHORIZATION_CODE_PREFIX, AUTHORIZATION_CODE_TTL_MS } from "#lib/server/oauth/config.js";
import { createOAuthAuthorizationCode, findOAuthClient, getOAuthAuthorizePageData } from "#lib/server/oauth/store.js";

export const trailingSlash = "never";

function noStoreHeaders(event) {
    event.setHeaders({
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
    });
}

async function readAuthorizationRequest(event) {
    const clientId = event.url.searchParams.get("client_id");

    if (!clientId) {
        throw error(400, "The client_id parameter is required.");
    }

    const client = await findOAuthClient(clientId);

    if (!client) {
        throw error(400, "Unknown OAuth client.");
    }

    const parsed = parseAuthorizationRequest({
        searchParams: event.url.searchParams,
        client,
        issuer: getAppOrigin(),
    });

    if (!parsed.ok) {
        if (parsed.redirectUri) {
            throw redirect(303, buildAuthorizationErrorRedirect(parsed), { external: true });
        }

        throw error(400, parsed.description);
    }

    return { client, request: parsed.request };
}

function requireSession(event) {
    if (event.locals.authMethod !== "session" || !event.locals.user) {
        rememberPostLoginReturn(event.cookies, `${event.url.pathname}${event.url.search}`);
        throw redirect(303, "/login");
    }

    return event.locals.user;
}

async function issueAuthorizationCode({ user, client, request }) {
    const code = `${AUTHORIZATION_CODE_PREFIX}${nanoid(48)}`;

    await createOAuthAuthorizationCode({
        codeId: generateId(),
        codeHash: await hashToken(code),
        grantId: generateId(),
        userId: user.id,
        clientId: client.id,
        redirectUri: request.redirectUri,
        codeChallenge: request.codeChallenge,
        resource: request.resource,
        scopes: request.scopes,
        expiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS),
    });

    throw redirect(
        303,
        buildAuthorizationCodeRedirect({
            redirectUri: request.redirectUri,
            code,
            state: request.state,
            issuer: getAppOrigin(),
        }),
        { external: true },
    );
}

export async function load(event) {
    noStoreHeaders(event);

    const { client, request } = await readAuthorizationRequest(event);
    const user = requireSession(event);
    const pageData = await getOAuthAuthorizePageData(client.id, user.id, request.resource);

    if (!pageData.client) {
        throw error(400, "Unknown OAuth client.");
    }

    const grantedScopes = pageData.grant?.scopes ?? [];
    const granted = request.scopes.every((scope) => grantedScopes.includes(scope));

    if (granted && !request.forceConsent) {
        await issueAuthorizationCode({ user, client, request });
    }

    return {
        clientName: pageData.client.name,
        redirectUri: request.redirectUri,
        redirectHost: new URL(request.redirectUri).host,
        accountEmail: user.email,
        scopes: request.scopes,
        hidden: {
            client_id: client.id,
            redirect_uri: request.redirectUri,
            response_type: request.responseType,
            scope: request.scopes.join(" "),
            state: request.state ?? "",
            code_challenge: request.codeChallenge,
            code_challenge_method: request.codeChallengeMethod,
            resource: request.resource,
        },
    };
}

export const actions = {
    default: async (event) => {
        noStoreHeaders(event);

        const { client, request } = await readAuthorizationRequest(event);
        const user = requireSession(event);
        const data = await event.request.formData();
        const decision = data.get("decision");

        if (decision === "deny") {
            throw redirect(
                303,
                buildAuthorizationErrorRedirect({
                    redirectUri: request.redirectUri,
                    error: "access_denied",
                    description: "The user denied the request.",
                    state: request.state,
                    issuer: getAppOrigin(),
                }),
                { external: true },
            );
        }

        if (decision !== "allow") {
            return fail(400, { errorKey: "decision_invalid" });
        }

        await issueAuthorizationCode({ user, client, request });
    },
};
