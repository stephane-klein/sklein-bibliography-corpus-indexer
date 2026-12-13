import { sameResource } from "./metadata.js";
import { verifyCodeChallenge } from "./pkce.js";

// Pure decisions for the token endpoint. The store loads the row and applies
// the writes; keeping the checks here makes every branch testable without a
// database.

export function planAuthorizationCodeExchange({ row, clientId, redirectUri, codeVerifier, resource, now }) {
    if (!row || row.used_at !== null || row.client_id !== clientId || row.grant_revoked_at !== null) {
        return { error: "invalid_grant" };
    }

    if (row.expires_at.getTime() <= now.getTime()) {
        return { error: "invalid_grant" };
    }

    if (row.redirect_uri !== redirectUri) {
        return { error: "invalid_grant" };
    }

    if (resource !== null && !sameResource(resource, row.resource)) {
        return { error: "invalid_target" };
    }

    if (!verifyCodeChallenge(codeVerifier, row.code_challenge)) {
        return { error: "invalid_grant" };
    }

    return { ok: true };
}

export function planRefreshTokenRotation({ row, clientId, requestedScopes, resource, now }) {
    if (!row || row.client_id !== clientId || row.grant_revoked_at !== null || row.revoked_at !== null) {
        return { error: "invalid_grant" };
    }

    if (row.expires_at.getTime() <= now.getTime()) {
        return { error: "invalid_grant" };
    }

    if (row.rotated_at !== null) {
        return { error: "invalid_grant", revokeGrant: true };
    }

    if (resource !== null && !sameResource(resource, row.resource)) {
        return { error: "invalid_target" };
    }

    const scopes = requestedScopes ?? row.scopes;

    if (!scopes.every((scope) => row.scopes.includes(scope))) {
        return { error: "invalid_scope" };
    }

    return { ok: true, scopes };
}
