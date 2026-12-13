import { nanoid } from "nanoid";

import { generateId, hashToken } from "#lib/server/auth/index.js";
import { sql } from "#lib/server/pg.js";

import { ACCESS_TOKEN_PREFIX, ACCESS_TOKEN_TTL_MS, REFRESH_TOKEN_PREFIX, REFRESH_TOKEN_TTL_MS } from "./config.js";
import { planAuthorizationCodeExchange, planRefreshTokenRotation } from "./token-plan.js";

export async function findOAuthClient(clientId) {
    const [row] = await sql`
        SELECT id,
               name,
               redirect_uris,
               token_endpoint_auth_method,
               client_secret_hash,
               grant_types,
               created_at,
               last_used_at
        FROM oauth_clients
        WHERE id = ${clientId}
    `;

    return row ?? null;
}

export async function countOAuthClients() {
    const [row] = await sql`SELECT count(*)::int AS count FROM oauth_clients`;

    return row.count;
}

export async function createOAuthClient({
    id,
    name,
    redirectUris,
    tokenEndpointAuthMethod,
    clientSecretHash,
    grantTypes,
}) {
    const [row] = await sql`
        INSERT INTO oauth_clients (
            id,
            name,
            redirect_uris,
            token_endpoint_auth_method,
            client_secret_hash,
            grant_types
        )
        VALUES (
            ${id},
            ${name},
            ${sql.json(redirectUris)},
            ${tokenEndpointAuthMethod},
            ${clientSecretHash ?? null},
            ${grantTypes}::text[]
        )
        RETURNING id,
                  name,
                  redirect_uris,
                  token_endpoint_auth_method,
                  client_secret_hash,
                  grant_types,
                  created_at,
                  last_used_at
    `;

    return row;
}

export async function touchOAuthClient(clientId) {
    await sql`UPDATE oauth_clients SET last_used_at = now() WHERE id = ${clientId}`;
}

export async function getOAuthAuthorizePageData(clientId, userId, resource) {
    const [row] = await sql.unsafe(
        `SELECT get_oauth_authorize_page_data(
            _client_id => $1::text,
            _user_id => $2::text,
            _resource => $3::text
        ) AS data`,
        [clientId, userId, resource],
    );

    return row.data;
}

export async function createOAuthAuthorizationCode({
    codeId,
    codeHash,
    grantId,
    userId,
    clientId,
    redirectUri,
    codeChallenge,
    resource,
    scopes,
    expiresAt,
}) {
    const [row] = await sql.unsafe(
        `SELECT create_oauth_authorization_code(
            _code_id => $1::text,
            _code_hash => $2::text,
            _grant_id => $3::text,
            _user_id => $4::text,
            _client_id => $5::text,
            _redirect_uri => $6::text,
            _code_challenge => $7::text,
            _resource => $8::text,
            _scopes => $9::text[],
            _expires_at => $10::timestamptz
        ) AS data`,
        [codeId, codeHash, grantId, userId, clientId, redirectUri, codeChallenge, resource, scopes, expiresAt],
    );

    return row.data;
}

export async function deleteExpiredOAuthAuthorizationCodes() {
    await sql`
        DELETE FROM oauth_authorization_codes
        WHERE expires_at < now() - interval '1 day'
    `;
}

async function issueTokenPair(tx, { grantId, scopes, resource, now, includeRefreshToken }) {
    const accessToken = `${ACCESS_TOKEN_PREFIX}${nanoid(48)}`;
    const accessTokenHash = await hashToken(accessToken);
    const accessExpiresAt = new Date(now.getTime() + ACCESS_TOKEN_TTL_MS);
    const refreshToken = includeRefreshToken ? `${REFRESH_TOKEN_PREFIX}${nanoid(48)}` : null;
    const refreshTokenHash = refreshToken ? await hashToken(refreshToken) : null;
    const refreshExpiresAt = refreshToken ? new Date(now.getTime() + REFRESH_TOKEN_TTL_MS) : null;

    if (refreshToken) {
        await tx`
            INSERT INTO oauth_tokens (id, grant_id, kind, token_hash, scopes, resource, expires_at)
            VALUES
                (${generateId()}, ${grantId}, 'access', ${accessTokenHash}, ${scopes}::text[], ${resource}, ${accessExpiresAt}),
                (${generateId()}, ${grantId}, 'refresh', ${refreshTokenHash}, ${scopes}::text[], ${resource}, ${refreshExpiresAt})
        `;
    } else {
        await tx`
            INSERT INTO oauth_tokens (id, grant_id, kind, token_hash, scopes, resource, expires_at)
            VALUES (${generateId()}, ${grantId}, 'access', ${accessTokenHash}, ${scopes}::text[], ${resource}, ${accessExpiresAt})
        `;
    }

    return {
        accessToken,
        refreshToken,
        scopes,
        expiresIn: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
    };
}

export async function exchangeAuthorizationCode({
    code,
    clientId,
    client,
    redirectUri,
    codeVerifier,
    resource,
    now = new Date(),
}) {
    const codeHash = await hashToken(code);

    return sql.begin(async (tx) => {
        const [row] = await tx`
            SELECT c.id,
                   c.grant_id,
                   c.client_id,
                   c.redirect_uri,
                   c.code_challenge,
                   c.resource,
                   c.scopes,
                   c.expires_at,
                   c.used_at,
                   g.revoked_at AS grant_revoked_at
            FROM oauth_authorization_codes c
            INNER JOIN oauth_grants g ON g.id = c.grant_id
            WHERE c.code_hash = ${codeHash}
            FOR UPDATE OF c
        `;

        const plan = planAuthorizationCodeExchange({
            row,
            clientId,
            redirectUri,
            codeVerifier,
            resource,
            now,
        });

        if (plan.error) {
            return { error: plan.error };
        }
        const [consumed] = await tx`
            UPDATE oauth_authorization_codes
            SET used_at = now()
            WHERE id = ${row.id} AND used_at IS NULL
            RETURNING id
        `;

        if (!consumed) {
            return { error: "invalid_grant" };
        }

        const tokens = await issueTokenPair(tx, {
            grantId: row.grant_id,
            scopes: row.scopes,
            resource: row.resource,
            now,
            includeRefreshToken: client.grant_types.includes("refresh_token"),
        });

        await tx`UPDATE oauth_clients SET last_used_at = now() WHERE id = ${clientId}`;

        return { ok: true, tokens };
    });
}

export async function rotateRefreshToken({
    refreshToken,
    clientId,
    client,
    scopes: requestedScopes = null,
    resource = null,
    now = new Date(),
}) {
    const tokenHash = await hashToken(refreshToken);

    return sql.begin(async (tx) => {
        const [row] = await tx`
            SELECT t.id,
                   t.grant_id,
                   t.scopes,
                   t.resource,
                   t.expires_at,
                   t.rotated_at,
                   t.revoked_at,
                   g.client_id,
                   g.revoked_at AS grant_revoked_at
            FROM oauth_tokens t
            INNER JOIN oauth_grants g ON g.id = t.grant_id
            WHERE t.token_hash = ${tokenHash} AND t.kind = 'refresh'
            FOR UPDATE OF t
        `;

        const plan = planRefreshTokenRotation({
            row,
            clientId,
            requestedScopes,
            resource,
            now,
        });

        if (plan.error) {
            if (plan.revokeGrant) {
                await tx`
                    UPDATE oauth_grants
                    SET revoked_at = now()
                    WHERE id = ${row.grant_id} AND revoked_at IS NULL
                `;
            }

            return { error: plan.error };
        }

        await tx`
            UPDATE oauth_tokens
            SET rotated_at = now()
            WHERE id = ${row.id} AND rotated_at IS NULL
        `;

        const tokens = await issueTokenPair(tx, {
            grantId: row.grant_id,
            scopes: plan.scopes,
            resource: row.resource,
            now,
            includeRefreshToken: client.grant_types.includes("refresh_token"),
        });

        await tx`UPDATE oauth_clients SET last_used_at = now() WHERE id = ${clientId}`;

        return { ok: true, tokens };
    });
}

export async function revokeOAuthToken({ token, client }) {
    const tokenHash = await hashToken(token);

    await sql.begin(async (tx) => {
        const [row] = await tx`
            SELECT t.id,
                   t.grant_id,
                   t.kind
            FROM oauth_tokens t
            INNER JOIN oauth_grants g ON g.id = t.grant_id
            WHERE t.token_hash = ${tokenHash}
              AND g.client_id = ${client.id}
            LIMIT 1
        `;

        if (!row) {
            return;
        }

        if (row.kind === "refresh") {
            await tx`
                UPDATE oauth_grants
                SET revoked_at = now()
                WHERE id = ${row.grant_id} AND revoked_at IS NULL
            `;
            return;
        }

        await tx`
            UPDATE oauth_tokens
            SET revoked_at = now()
            WHERE id = ${row.id} AND revoked_at IS NULL
        `;
    });
}

export async function revokeOAuthGrant({ grantId, userId }) {
    const rows = await sql`
        UPDATE oauth_grants
        SET revoked_at = now()
        WHERE id = ${grantId}
          AND user_id = ${userId}
          AND revoked_at IS NULL
        RETURNING id
    `;

    return rows.length > 0;
}

export async function validateOAuthAccessToken(rawToken) {
    const tokenHash = await hashToken(rawToken);

    const [row] = await sql`
        SELECT t.id AS token_id,
               t.scopes,
               t.resource,
               t.expires_at,
               g.id AS grant_id,
               g.client_id,
               c.name AS client_name,
               u.id AS user_id,
               u.email,
               u.display_name,
               u.locale,
               u.home_page,
               u.invitation_quota,
               u.is_admin,
               u.is_active,
               u.consent_welcome_completed_at,
               a.last_seen_at
        FROM oauth_tokens t
        INNER JOIN oauth_grants g ON g.id = t.grant_id
        INNER JOIN oauth_clients c ON c.id = g.client_id
        INNER JOIN users u ON u.id = g.user_id
        LEFT JOIN user_activity a ON a.user_id = u.id
        WHERE t.token_hash = ${tokenHash}
          AND t.kind = 'access'
          AND t.revoked_at IS NULL
          AND t.expires_at > now()
          AND g.revoked_at IS NULL
    `;

    if (!row || !row.is_active) {
        return null;
    }

    await sql`
        UPDATE oauth_grants
        SET last_used_at = now()
        WHERE id = ${row.grant_id}
          AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')
    `;

    return {
        id: row.token_id,
        grantId: row.grant_id,
        clientId: row.client_id,
        clientName: row.client_name,
        scopes: row.scopes,
        resource: row.resource,
        lastSeenAt: row.last_seen_at,
        user: {
            id: row.user_id,
            email: row.email,
            display_name: row.display_name,
            locale: row.locale,
            home_page: row.home_page,
            invitation_quota: row.invitation_quota,
            is_admin: row.is_admin,
            consentWelcomeCompletedAt: row.consent_welcome_completed_at,
        },
    };
}

export async function getOAuthConnectionsPageData(userId) {
    const [row] = await sql.unsafe(`SELECT get_oauth_connections_page_data(_user_id => $1::text) AS data`, [userId]);

    return row.data;
}
