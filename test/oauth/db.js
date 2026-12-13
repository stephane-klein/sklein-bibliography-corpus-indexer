import assert from "node:assert/strict";
import test from "node:test";

import { generateId } from "../../src/lib/server/auth/index.js";

const hasDatabase = Boolean(process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL);
const { sql } = hasDatabase ? await import("../../src/lib/server/pg.js") : { sql: null };

const RESOURCE = "https://corpus.example.test/mcp/readonly/";
const REDIRECT_URI = "https://chatgpt.com/connector_platform_oauth_redirect";
const CODE_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

class Rollback extends Error {}

async function withRollback(callback) {
    if (!hasDatabase) return;

    try {
        await sql.begin(async (tx) => {
            await callback(tx);
            throw new Rollback();
        });
    } catch (error) {
        if (!(error instanceof Rollback)) throw error;
    }
}

async function createUser(tx) {
    const id = generateId();

    await tx`
        INSERT INTO users (id, email, display_name)
        VALUES (${id}, ${`${id}@example.com`}, ${"OAuth Test"})
    `;

    return id;
}

async function createClient(tx) {
    const id = `mcpc_${generateId()}`;

    await tx`
        INSERT INTO oauth_clients (
            id,
            name,
            redirect_uris,
            token_endpoint_auth_method,
            grant_types
        )
        VALUES (
            ${id},
            ${"ChatGPT"},
            ${JSON.stringify([REDIRECT_URI])}::jsonb,
            ${"none"},
            ${["authorization_code", "refresh_token"]}::text[]
        )
    `;

    return id;
}

async function createCode(tx, { userId, clientId, codeHash, grantId = generateId() }) {
    const [row] = await tx.unsafe(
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
        [
            generateId(),
            codeHash,
            grantId,
            userId,
            clientId,
            REDIRECT_URI,
            CODE_CHALLENGE,
            RESOURCE,
            ["mcp:read"],
            new Date(Date.now() + 5 * 60 * 1000),
        ],
    );

    return row.data;
}

test("creates a grant and an authorization code in one statement", async () => {
    await withRollback(async (tx) => {
        const userId = await createUser(tx);
        const clientId = await createClient(tx);

        const data = await createCode(tx, { userId, clientId, codeHash: generateId() });

        assert.ok(data.grant_id);
        assert.ok(data.code_id);

        const [page] = await tx.unsafe(
            `SELECT get_oauth_authorize_page_data(
                _client_id => $1::text,
                _user_id => $2::text,
                _resource => $3::text
            ) AS data`,
            [clientId, userId, RESOURCE],
        );

        assert.equal(page.data.client.name, "ChatGPT");
        assert.deepEqual(page.data.grant.scopes, ["mcp:read"]);
    });
});

test("reuses an active grant and updates its scopes", async () => {
    await withRollback(async (tx) => {
        const userId = await createUser(tx);
        const clientId = await createClient(tx);

        const first = await createCode(tx, { userId, clientId, codeHash: generateId() });
        const second = await createCode(tx, {
            userId,
            clientId,
            codeHash: generateId(),
            grantId: generateId(),
        });

        assert.equal(first.grant_id, second.grant_id);

        const [counts] = await tx`
            SELECT count(*)::int AS grants
            FROM oauth_grants
            WHERE user_id = ${userId}
        `;

        assert.equal(counts.grants, 1);
    });
});

test("creates a new grant after the previous one is revoked", async () => {
    await withRollback(async (tx) => {
        const userId = await createUser(tx);
        const clientId = await createClient(tx);

        const first = await createCode(tx, { userId, clientId, codeHash: generateId() });

        await tx`
            UPDATE oauth_grants
            SET revoked_at = now()
            WHERE id = ${first.grant_id}
        `;

        const second = await createCode(tx, {
            userId,
            clientId,
            codeHash: generateId(),
            grantId: generateId(),
        });

        assert.notEqual(first.grant_id, second.grant_id);
    });
});

test("lists an active grant with its live token counts", async () => {
    await withRollback(async (tx) => {
        const userId = await createUser(tx);
        const clientId = await createClient(tx);
        const data = await createCode(tx, { userId, clientId, codeHash: generateId() });

        await tx`
            INSERT INTO oauth_tokens (id, grant_id, kind, token_hash, scopes, resource, expires_at)
            VALUES
                (${generateId()}, ${data.grant_id}, 'access', ${generateId()}, ${["mcp:read"]}::text[], ${RESOURCE}, ${new Date(Date.now() + 3600_000)}),
                (${generateId()}, ${data.grant_id}, 'refresh', ${generateId()}, ${["mcp:read"]}::text[], ${RESOURCE}, ${new Date(Date.now() + 86400_000)})
        `;

        const [page] = await tx.unsafe(`SELECT get_oauth_connections_page_data(_user_id => $1::text) AS data`, [
            userId,
        ]);

        assert.equal(page.data.grants.length, 1);
        assert.equal(page.data.grants[0].client_name, "ChatGPT");
        assert.equal(page.data.grants[0].active_access_tokens, 1);
        assert.equal(page.data.grants[0].active_refresh_tokens, 1);
    });
});

test("includes OAuth state in the welcome page data", async () => {
    await withRollback(async (tx) => {
        const userId = await createUser(tx);
        const clientId = await createClient(tx);

        await createCode(tx, { userId, clientId, codeHash: generateId() });

        const [page] = await tx.unsafe(`SELECT get_welcome_page_data(_user_id => $1::text) AS data`, [userId]);

        assert.equal(page.data.mcp.active_oauth_grant_count, 1);
        assert.equal(page.data.mcp.latest_oauth_client_name, "ChatGPT");
    });
});

test("includes OAuth fields in the access log page data", async () => {
    await withRollback(async (tx) => {
        const userId = await createUser(tx);
        const clientId = await createClient(tx);
        const data = await createCode(tx, { userId, clientId, codeHash: generateId() });

        await tx`
            INSERT INTO mcp_access_log (
                tool_name,
                query,
                success,
                user_id,
                oauth_grant_id,
                oauth_client_id,
                oauth_client_name
            )
            VALUES (
                ${"semanticSearch"},
                ${"condorcet"},
                true,
                ${userId},
                ${data.grant_id},
                ${clientId},
                ${"ChatGPT"}
            )
        `;

        const [page] = await tx.unsafe(
            `SELECT get_mcp_access_log_page_data(
                _user_id => $1::text,
                _from => NULL::date,
                _to => NULL::date,
                _limit => 10,
                _offset => 0
            ) AS data`,
            [userId],
        );

        assert.equal(page.data.rows[0].oauth_grant_id, data.grant_id);
        assert.equal(page.data.rows[0].oauth_client_id, clientId);
        assert.equal(page.data.rows[0].oauth_client_name, "ChatGPT");
    });
});
