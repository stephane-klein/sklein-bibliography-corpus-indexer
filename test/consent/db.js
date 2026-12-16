import assert from "node:assert/strict";
import test from "node:test";

import { generateId } from "../../src/lib/server/auth/index.js";
import { mergeConsentAvailability } from "../../src/lib/server/consent/plan.js";
import { parse, validConfig } from "./fixtures.js";

const hasDatabase = Boolean(process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL);
const { sql } = hasDatabase ? await import("../../src/lib/server/pg.js") : { sql: null };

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

async function createUser(tx, { id = generateId(), email = `${id}@example.com`, displayName = "Test User" } = {}) {
    await tx`
        INSERT INTO users (id, email, display_name)
        VALUES (${id}, ${email}, ${displayName})
    `;
    return id;
}

async function sync(tx, config, now) {
    const [current] = await tx.unsafe(`SELECT get_consent_config() AS data`);
    const merged = mergeConsentAvailability(config, current.data?.document ?? null, now);
    const [row] = await tx.unsafe(
        `SELECT sync_consent_config(
            _revision => $1::timestamptz,
            _fingerprint => $2::text,
            _document => $3::text::jsonb
        ) AS data`,
        [config.revision ?? now, config.fingerprint, JSON.stringify(merged)],
    );
    return row.data;
}

test("syncs a configuration, computes the gate and records connections", async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM consent_config_versions`;
        const userId = await createUser(tx);
        const config = parse(validConfig()).config;
        const now = new Date().toISOString();

        const first = await sync(tx, config, now);
        assert.equal(first.changed, true);
        assert.equal(first.fingerprint, config.fingerprint);
        assert.ok(first.appliedAt);

        const [stored] = await tx.unsafe(`SELECT get_consent_config() AS data`);
        assert.equal(stored.data.fingerprint, config.fingerprint);
        assert.equal(stored.data.document.consents[0].availableAt, now);

        const again = await sync(tx, config, now);
        assert.equal(again.changed, false);
        assert.equal(again.fingerprint, config.fingerprint);
        assert.equal(again.appliedAt, first.appliedAt);

        const [gate] = await tx.unsafe(
            `SELECT get_consent_gate_state(_user_id => $1::text, _locale => $2::text) AS data`,
            [userId, "en"],
        );
        assert.equal(gate.data.blocking, false);
        assert.equal(gate.data.pendingCount, 2);
        assert.equal(gate.data.nearest.kind, "days");
        assert.equal(gate.data.nearest.defaultLabel, "Nothing");

        const [page] = await tx.unsafe(
            `SELECT get_consent_page_data(_user_id => $1::text, _locale => $2::text) AS data`,
            [userId, "en"],
        );
        assert.equal(page.data.consents.length, 3);
        assert.equal(page.data.consentsFingerprint, config.consentsFingerprint);

        const [effective] = await tx.unsafe(
            `SELECT get_user_effective_consent(
                _user_id => $1::text,
                _consent_id => $2::text,
                _locale => $3::text
            ) AS data`,
            [userId, "access_visibility", "en"],
        );
        assert.equal(effective.data.state, "pending");
        assert.equal(effective.data.value, "none");
        assert.equal(effective.data.source, "default");

        const [connection] = await tx.unsafe(
            `SELECT record_user_activity(
                _user_id => $1::text,
                _connection_gap => $2::interval,
                _visit_gap => $3::interval,
                _browser_session => $4::boolean
            ) AS data`,
            [userId, "2 hours", "30 minutes", false],
        );
        assert.equal(connection.data.connection, true);

        const [charterCount] = await tx.unsafe(
            `SELECT connection_count FROM consent_activity WHERE user_id = $1 AND consent_id = $2`,
            [userId, "charter"],
        );
        assert.equal(charterCount.connection_count, 1);

        const [sameVisit] = await tx.unsafe(
            `SELECT record_user_activity(
                _user_id => $1::text,
                _connection_gap => $2::interval,
                _visit_gap => $3::interval,
                _browser_session => $4::boolean
            ) AS data`,
            [userId, "2 hours", "30 minutes", false],
        );
        assert.equal(sameVisit.data.connection, false);

        await tx`UPDATE user_activity SET last_seen_at = now() - interval '3 hours' WHERE user_id = ${userId}`;

        const [nextVisit] = await tx.unsafe(
            `SELECT record_user_activity(
                _user_id => $1::text,
                _connection_gap => $2::interval,
                _visit_gap => $3::interval,
                _browser_session => $4::boolean
            ) AS data`,
            [userId, "2 hours", "30 minutes", false],
        );
        assert.equal(nextVisit.data.connection, true);

        const [charterCountAgain] = await tx.unsafe(
            `SELECT connection_count FROM consent_activity WHERE user_id = $1 AND consent_id = $2`,
            [userId, "charter"],
        );
        assert.equal(charterCountAgain.connection_count, 2);

        await tx`
            INSERT INTO consent_answers (
                user_id, statement_id, statement_version, statement_fingerprint,
                config_revision, kind, accepted, option_id
            ) VALUES (
                ${userId}, 'access_visibility', 1, ${config.consents[0].contentFingerprint},
                ${config.revision}, 'single_choice', NULL, 'none'
            )
        `;

        const [answered] = await tx.unsafe(
            `SELECT get_user_effective_consent(
                _user_id => $1::text,
                _consent_id => $2::text,
                _locale => $3::text
            ) AS data`,
            [userId, "access_visibility", "en"],
        );
        assert.equal(answered.data.state, "answered");
        assert.equal(answered.data.value, "none");
        assert.equal(answered.data.source, "answer");

        const [history] = await tx.unsafe(
            `SELECT get_user_consents_page_data(_user_id => $1::text, _locale => $2::text) AS data`,
            [userId, "en"],
        );
        assert.equal(history.data.history.length, 1);
        assert.equal(history.data.history[0].statementId, "access_visibility");
        assert.equal(history.data.consentsFingerprint, config.consentsFingerprint);
        assert.ok(history.data.revision);

        const reduced = validConfig();
        reduced.consents = reduced.consents.filter((consent) => consent.id !== "feedback");
        const reducedConfig = parse(reduced).config;
        const reducedSync = await sync(tx, reducedConfig, now);
        assert.equal(reducedSync.changed, true);

        const [keptCounter] = await tx.unsafe(
            `SELECT connection_count FROM consent_activity WHERE user_id = $1 AND consent_id = $2`,
            [userId, "charter"],
        );
        assert.equal(keptCounter.connection_count, 2);

        // Rolling back to a configuration that already exists in the history
        // must insert a new current row, not be dismissed as a duplicate.
        const restored = await sync(tx, config, now);
        assert.equal(restored.changed, true);
        assert.equal(restored.fingerprint, config.fingerprint);

        const [restoredConfig] = await tx.unsafe(`SELECT get_consent_config() AS data`);
        assert.equal(restoredConfig.data.document.consents.length, 3);

        await tx`DELETE FROM users WHERE id = ${userId}`;

        const [answersAfterDelete] = await tx`
            SELECT count(*)::int AS n FROM consent_answers WHERE user_id = ${userId}
        `;
        const [activityAfterDelete] = await tx`
            SELECT count(*)::int AS n FROM user_activity WHERE user_id = ${userId}
        `;
        assert.equal(answersAfterDelete.n, 0);
        assert.equal(activityAfterDelete.n, 0);
    });
});

test("an immediate required consent blocks without a grace", async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM consent_config_versions`;
        const userId = await createUser(tx);
        const config = validConfig();

        delete config.consents[0].grace;
        delete config.consents[0].default;

        const parsed = parse(config).config;
        const now = new Date().toISOString();

        await sync(tx, parsed, now);

        const [effective] = await tx.unsafe(
            `SELECT get_user_effective_consent(
                _user_id => $1::text,
                _consent_id => $2::text,
                _locale => $3::text
            ) AS data`,
            [userId, "access_visibility", "en"],
        );
        assert.equal(effective.data.state, "mandatory");
        assert.equal(effective.data.source, "none");
        assert.equal(effective.data.value, null);

        const [gate] = await tx.unsafe(
            `SELECT get_consent_gate_state(_user_id => $1::text, _locale => $2::text) AS data`,
            [userId, "en"],
        );
        assert.equal(gate.data.blocking, true);
        assert.equal(gate.data.pendingCount, 1);
    });
});

test("makes a consent mandatory after its time grace", async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM consent_config_versions`;
        const userId = await createUser(tx);
        const config = parse(validConfig()).config;
        const past = new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString();

        await sync(tx, config, past);

        const [gate] = await tx.unsafe(
            `SELECT get_consent_gate_state(_user_id => $1::text, _locale => $2::text) AS data`,
            [userId, "en"],
        );

        assert.equal(gate.data.blocking, true);
        assert.equal(gate.data.pendingCount, 1);
        assert.equal(gate.data.nearest.kind, "connections");
    });
});
