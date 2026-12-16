import assert from "node:assert/strict";
import test from "node:test";
import * as yaml from "js-yaml";

import { generateId } from "../../src/lib/server/auth/index.js";
import { parseConsentConfig } from "../../src/lib/server/consent/config-parse.js";
import { mergeConsentAvailability } from "../../src/lib/server/consent/plan.js";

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

function activityConfig() {
    const raw = {
        revision: "2026-12-15T12:00:00Z",
        consents: [
            {
                id: "access_visibility",
                version: 2,
                kind: "single_choice",
                required: false,
                default: "none",
                title: { en: "Activity", fr: "Activité" },
                description: { en: "Share visits.", fr: "Partager les visites." },
                options: [
                    { id: "precise", label: { en: "Precise", fr: "Précis" } },
                    { id: "daily", label: { en: "Daily", fr: "Jours" } },
                    { id: "none", label: { en: "Nothing", fr: "Rien" } },
                ],
            },
        ],
    };
    const result = parseConsentConfig(yaml.dump(raw), { locales: ["en", "fr"] });

    if (!result.ok) {
        throw new Error(`Invalid activity config: ${JSON.stringify(result.errors)}`);
    }

    return result.config;
}

async function syncConfig(tx, config) {
    const [current] = await tx.unsafe(`SELECT get_consent_config() AS data`);
    const merged = mergeConsentAvailability(config, current.data?.document ?? null, config.revision);
    const [row] = await tx.unsafe(
        `SELECT sync_consent_config(
            _revision => $1::timestamptz,
            _fingerprint => $2::text,
            _document => $3::text::jsonb
        ) AS data`,
        [config.revision, config.fingerprint, JSON.stringify(merged)],
    );

    return row.data;
}

async function createUser(
    tx,
    {
        id = generateId(),
        email = `${id}@example.com`,
        displayName = "Test User",
        isAdmin = false,
        isActive = true,
    } = {},
) {
    await tx`
        INSERT INTO users (id, email, display_name, is_admin, is_active)
        VALUES (${id}, ${email}, ${displayName}, ${isAdmin}, ${isActive})
    `;
    return id;
}

async function answer(tx, userId, config, optionId) {
    const consent = config.consents[0];

    await tx`
        INSERT INTO consent_answers (
            user_id,
            statement_id,
            statement_version,
            statement_fingerprint,
            config_revision,
            kind,
            accepted,
            option_id
        ) VALUES (
            ${userId},
            'access_visibility',
            ${consent.version},
            ${consent.contentFingerprint},
            ${config.revision},
            'single_choice',
            NULL,
            ${optionId}
        )
    `;
}

async function record(tx, userId, browserSession = true) {
    const [row] = await tx.unsafe(
        `SELECT record_user_activity(
            _user_id => $1::text,
            _connection_gap => $2::interval,
            _visit_gap => $3::interval,
            _browser_session => $4::boolean
        ) AS data`,
        [userId, "2 hours", "30 minutes", browserSession],
    );
    return row.data;
}

async function counts(tx, userId) {
    const [visits] = await tx`SELECT count(*)::int AS n FROM activity_visits WHERE user_id = ${userId}`;
    const [presence] = await tx`
        SELECT count(*)::int AS n
        FROM activity_presence p
        JOIN activity_visits v ON v.id = p.visit_id
        WHERE v.user_id = ${userId}
    `;
    const [days] = await tx`SELECT count(*)::int AS n FROM activity_days WHERE user_id = ${userId}`;
    const [day] = await tx`
        SELECT visit_count FROM activity_days WHERE user_id = ${userId} ORDER BY day DESC LIMIT 1
    `;

    return { visits: visits.n, presence: presence.n, days: days.n, visitCount: day?.visit_count ?? 0 };
}

test("writes no presence when the consent is not answered or is none", async () => {
    await withRollback(async (tx) => {
        const config = activityConfig();
        await syncConfig(tx, config);
        const userId = await createUser(tx);

        await record(tx, userId, true);
        assert.deepEqual(await counts(tx, userId), { visits: 0, presence: 0, days: 0, visitCount: 0 });

        const [activity] = await tx`
            SELECT last_seen_at, last_browser_at FROM user_activity WHERE user_id = ${userId}
        `;
        assert.ok(activity.last_seen_at);
        assert.ok(activity.last_browser_at);

        await answer(tx, userId, config, "none");
        await tx`UPDATE user_activity SET last_seen_at = now() - interval '1 hour' WHERE user_id = ${userId}`;
        await record(tx, userId, true);
        assert.deepEqual(await counts(tx, userId), { visits: 0, presence: 0, days: 0, visitCount: 0 });
    });
});

test("writes only daily rows at the daily level and counts new visits after the gap", async () => {
    await withRollback(async (tx) => {
        const config = activityConfig();
        await syncConfig(tx, config);
        const userId = await createUser(tx);
        await answer(tx, userId, config, "daily");

        await record(tx, userId, true);
        assert.deepEqual(await counts(tx, userId), { visits: 0, presence: 0, days: 1, visitCount: 1 });

        await tx`
            UPDATE user_activity
            SET last_seen_at = now() - interval '10 minutes', last_browser_at = now() - interval '10 minutes'
            WHERE user_id = ${userId}
        `;
        await record(tx, userId, true);
        assert.deepEqual(await counts(tx, userId), { visits: 0, presence: 0, days: 1, visitCount: 1 });

        await tx`
            UPDATE user_activity
            SET last_seen_at = now() - interval '40 minutes', last_browser_at = now() - interval '10 minutes'
            WHERE user_id = ${userId}
        `;
        await record(tx, userId, true);
        assert.deepEqual(await counts(tx, userId), { visits: 0, presence: 0, days: 1, visitCount: 2 });

        const [my] = await tx.unsafe(`SELECT get_my_activity_page_data(_user_id => $1::text) AS data`, [userId]);
        assert.equal(my.data.consent.value, "daily");
        assert.equal(my.data.visits.length, 0);
        assert.equal(my.data.presenceDays.length, 0);
        assert.equal(my.data.days.length, 1);
        assert.equal(my.data.days[0].visitCount, 2);
    });
});

test("writes visits, buckets and days at the precise level and splits after 30 minutes", async () => {
    await withRollback(async (tx) => {
        const config = activityConfig();
        await syncConfig(tx, config);
        const userId = await createUser(tx);
        await answer(tx, userId, config, "precise");

        // An API token request is not browser presence.
        await record(tx, userId, false);
        assert.deepEqual(await counts(tx, userId), { visits: 0, presence: 0, days: 0, visitCount: 0 });

        await record(tx, userId, true);
        assert.deepEqual(await counts(tx, userId), { visits: 1, presence: 1, days: 1, visitCount: 1 });

        await tx`
            UPDATE user_activity
            SET last_seen_at = now() - interval '10 minutes', last_browser_at = now() - interval '10 minutes'
            WHERE user_id = ${userId}
        `;
        await record(tx, userId, true);
        assert.deepEqual(await counts(tx, userId), { visits: 1, presence: 1, days: 1, visitCount: 1 });

        await tx`
            UPDATE user_activity
            SET last_seen_at = now() - interval '40 minutes', last_browser_at = now() - interval '10 minutes'
            WHERE user_id = ${userId}
        `;
        await record(tx, userId, true);
        assert.deepEqual(await counts(tx, userId), { visits: 2, presence: 2, days: 1, visitCount: 2 });

        const [my] = await tx.unsafe(`SELECT get_my_activity_page_data(_user_id => $1::text) AS data`, [userId]);
        assert.equal(my.data.consent.value, "precise");
        assert.equal(my.data.visits.length, 2);
        assert.equal(my.data.presenceDays.length, 14);
        assert.equal(my.data.presenceDays[0].segments.length, 1);
        assert.equal(my.data.presenceDays[0].segments[0].to - my.data.presenceDays[0].segments[0].from, 15);
        assert.equal(my.data.habitualSlots.length, 1);
        assert.equal(my.data.habitualSlots[0].toHour - my.data.habitualSlots[0].fromHour, 2);
    });
});

test("prunes detailed rows when the consent is lowered or withdrawn", async () => {
    await withRollback(async (tx) => {
        const config = activityConfig();
        await syncConfig(tx, config);
        const userId = await createUser(tx);
        await answer(tx, userId, config, "precise");
        await record(tx, userId, true);
        await tx`
            UPDATE user_activity
            SET last_seen_at = now() - interval '40 minutes', last_browser_at = now() - interval '10 minutes'
            WHERE user_id = ${userId}
        `;
        await record(tx, userId, true);
        assert.deepEqual(await counts(tx, userId), { visits: 2, presence: 2, days: 1, visitCount: 2 });

        await answer(tx, userId, config, "daily");
        assert.deepEqual(await counts(tx, userId), { visits: 0, presence: 0, days: 1, visitCount: 2 });

        await answer(tx, userId, config, "none");
        assert.deepEqual(await counts(tx, userId), { visits: 0, presence: 0, days: 0, visitCount: 0 });
    });
});

test("returns the overview, records admin views and exposes them to the user", async () => {
    await withRollback(async (tx) => {
        const config = activityConfig();
        await syncConfig(tx, config);
        await tx`UPDATE users SET is_active = FALSE`;

        const adminId = await createUser(tx, { isAdmin: true, isActive: false });
        const targetId = await createUser(tx);
        const otherId = await createUser(tx);
        await answer(tx, targetId, config, "precise");
        await record(tx, targetId, true);

        const to = new Date();
        const from = new Date(to.getTime() - 30 * 24 * 3600 * 1000);

        const [overview] = await tx.unsafe(
            `SELECT get_admin_activity_page_data(
                _admin_user_id => $1::text,
                _from => $2::timestamptz,
                _to => $3::timestamptz
            ) AS data`,
            [adminId, from, to],
        );
        assert.equal(overview.data.forbidden, false);
        assert.deepEqual(overview.data.coverage, { precise: 1, daily: 0, none: 1, total: 2 });
        assert.equal(overview.data.active.today, 1);
        assert.equal(overview.data.visits.count, 1);
        assert.equal(overview.data.distribution.find((item) => item.key === "under_2").count, 1);
        assert.equal(overview.data.hourHeatmap.length, 0);
        assert.equal(overview.data.invitations.daily.length, 30);
        assert.equal(overview.data.accounts.daily.length, 30);

        const [forbiddenOverview] = await tx.unsafe(
            `SELECT get_admin_activity_page_data(
                _admin_user_id => $1::text,
                _from => $2::timestamptz,
                _to => $3::timestamptz
            ) AS data`,
            [targetId, from, to],
        );
        assert.equal(forbiddenOverview.data.forbidden, true);

        const [detail] = await tx.unsafe(
            `SELECT get_admin_user_activity_page_data(
                _admin_user_id => $1::text,
                _target_user_id => $2::text,
                _from => $3::timestamptz,
                _to => $4::timestamptz
            ) AS data`,
            [adminId, targetId, from, to],
        );
        assert.equal(detail.data.found, true);
        assert.equal(detail.data.target.email, `${targetId}@example.com`);
        assert.equal(detail.data.target.is_admin, false);
        assert.ok(detail.data.target.created_at);
        assert.equal(detail.data.consent.value, "precise");
        assert.equal(detail.data.visits.length, 1);
        assert.equal(detail.data.presenceDays.length, 14);
        assert.equal(detail.data.days.length, 1);

        await tx.unsafe(
            `SELECT get_admin_user_activity_page_data(
                _admin_user_id => $1::text,
                _target_user_id => $2::text,
                _from => $3::timestamptz,
                _to => $4::timestamptz
            ) AS data`,
            [adminId, targetId, from, to],
        );

        const [forbiddenDetail] = await tx.unsafe(
            `SELECT get_admin_user_activity_page_data(
                _admin_user_id => $1::text,
                _target_user_id => $2::text,
                _from => $3::timestamptz,
                _to => $4::timestamptz
            ) AS data`,
            [otherId, targetId, from, to],
        );
        assert.equal(forbiddenDetail.data.forbidden, true);

        const [my] = await tx.unsafe(`SELECT get_my_activity_page_data(_user_id => $1::text) AS data`, [targetId]);
        assert.equal(my.data.adminViews.total, 2);
        assert.equal(my.data.adminViews.rows.length, 1);
        assert.equal(my.data.adminViews.rows[0].viewCount, 2);
        assert.equal(my.data.adminViews.rows[0].adminName, "Test User");

        const [missing] = await tx.unsafe(
            `SELECT get_admin_user_activity_page_data(
                _admin_user_id => $1::text,
                _target_user_id => $2::text,
                _from => $3::timestamptz,
                _to => $4::timestamptz
            ) AS data`,
            [adminId, "missing-user", from, to],
        );
        assert.equal(missing.data.found, false);
    });
});

test("returns invitation sends and account creations for the period", async () => {
    await withRollback(async (tx) => {
        const adminId = await createUser(tx, { isAdmin: true });
        const invitedUserId = await createUser(tx);
        const directUserId = await createUser(tx);
        const oldUserId = await createUser(tx);
        await tx`UPDATE users SET created_at = ${new Date("2020-01-05T10:00:00Z")} WHERE id = ${invitedUserId}`;
        await tx`UPDATE users SET created_at = ${new Date("2020-01-08T10:00:00Z")} WHERE id = ${directUserId}`;
        await tx`UPDATE users SET created_at = ${new Date("2019-12-20T10:00:00Z")} WHERE id = ${oldUserId}`;

        const [acceptedInvitation] = await tx`
            INSERT INTO invitations (inviter_user_id, accepted_user_id, accepted_at)
            VALUES (${adminId}, ${invitedUserId}, ${new Date("2020-01-05T10:05:00Z")})
            RETURNING id
        `;
        const [pendingInvitation] = await tx`
            INSERT INTO invitations (inviter_user_id)
            VALUES (${adminId})
            RETURNING id
        `;
        const [oldInvitation] = await tx`
            INSERT INTO invitations (inviter_user_id, accepted_user_id, accepted_at)
            VALUES (${adminId}, ${oldUserId}, ${new Date("2019-12-20T10:05:00Z")})
            RETURNING id
        `;
        await tx`
            INSERT INTO invitation_email_sends (invitation_id, recipient, sent_at)
            VALUES
                (${acceptedInvitation.id}, 'a@example.com', ${new Date("2020-01-05T10:00:00Z")}),
                (${acceptedInvitation.id}, 'a@example.com', ${new Date("2020-01-09T10:00:00Z")}),
                (${pendingInvitation.id}, 'b@example.com', ${new Date("2020-01-07T10:00:00Z")}),
                (${oldInvitation.id}, 'c@example.com', ${new Date("2019-12-20T10:00:00Z")})
        `;

        const to = new Date("2020-01-10T12:00:00Z");
        const from = new Date(to.getTime() - 7 * 24 * 3600 * 1000);
        const [row] = await tx.unsafe(
            `SELECT get_admin_activity_page_data(
                _admin_user_id => $1::text,
                _from => $2::timestamptz,
                _to => $3::timestamptz
            ) AS data`,
            [adminId, from, to],
        );

        assert.equal(row.data.invitations.sent, 3);
        assert.equal(row.data.invitations.accepted, 1);
        assert.deepEqual(row.data.invitations.daily, [
            { day: "2020-01-04", count: 0 },
            { day: "2020-01-05", count: 1 },
            { day: "2020-01-06", count: 0 },
            { day: "2020-01-07", count: 1 },
            { day: "2020-01-08", count: 0 },
            { day: "2020-01-09", count: 1 },
            { day: "2020-01-10", count: 0 },
        ]);
        assert.deepEqual(row.data.accounts, {
            created: 2,
            invited: 1,
            daily: [
                { day: "2020-01-04", invited: 0, other: 0 },
                { day: "2020-01-05", invited: 1, other: 0 },
                { day: "2020-01-06", invited: 0, other: 0 },
                { day: "2020-01-07", invited: 0, other: 0 },
                { day: "2020-01-08", invited: 0, other: 1 },
                { day: "2020-01-09", invited: 0, other: 0 },
                { day: "2020-01-10", invited: 0, other: 0 },
            ],
        });
    });
});

test("returns no activity data for an account that does not share", async () => {
    await withRollback(async (tx) => {
        const config = activityConfig();
        await syncConfig(tx, config);
        const adminId = await createUser(tx, { isAdmin: true, isActive: false });
        const targetId = await createUser(tx);
        await record(tx, targetId, true);

        const to = new Date();
        const from = new Date(to.getTime() - 30 * 24 * 3600 * 1000);
        const [detail] = await tx.unsafe(
            `SELECT get_admin_user_activity_page_data(
                _admin_user_id => $1::text,
                _target_user_id => $2::text,
                _from => $3::timestamptz,
                _to => $4::timestamptz
            ) AS data`,
            [adminId, targetId, from, to],
        );

        assert.equal(detail.data.consent.value, "none");
        assert.equal(detail.data.visits.length, 0);
        assert.equal(detail.data.presenceDays.length, 0);
        assert.equal(detail.data.days.length, 0);
    });
});
