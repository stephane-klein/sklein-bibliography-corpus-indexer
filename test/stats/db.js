import assert from "node:assert/strict";
import test from "node:test";

import { generateId } from "../../src/lib/server/auth/index.js";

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

async function createUser(tx, { isActive = true, createdAt = null } = {}) {
    const id = generateId();

    if (createdAt === null) {
        await tx`
            INSERT INTO users (id, email, display_name, is_active)
            VALUES (${id}, ${`${id}@example.com`}, 'Test User', ${isActive})
        `;
    } else {
        await tx`
            INSERT INTO users (id, email, display_name, is_active, created_at)
            VALUES (${id}, ${`${id}@example.com`}, 'Test User', ${isActive}, ${createdAt})
        `;
    }

    return id;
}

async function recordLastSeen(tx, userId, day, offset = "12 hours") {
    await tx`
        INSERT INTO user_activity (user_id, last_seen_at)
        VALUES (
            ${userId},
            (${day}::date::timestamp AT TIME ZONE 'Europe/Paris') + ${offset}::interval
        )
    `;
}

test(
    "upsert_site_daily_stats counts active accounts per window and is idempotent",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const day = "2020-01-15";
            const todayUser = await createUser(tx);
            const weekUser = await createUser(tx);
            const monthUser = await createUser(tx);
            const oldUser = await createUser(tx);
            const inactiveUser = await createUser(tx, { isActive: false });

            await recordLastSeen(tx, todayUser, day);
            await recordLastSeen(tx, weekUser, day, "-3 days");
            await recordLastSeen(tx, monthUser, day, "-20 days");
            await recordLastSeen(tx, oldUser, day, "-40 days");
            await recordLastSeen(tx, inactiveUser, day);

            const [first] = await tx.unsafe("SELECT upsert_site_daily_stats(_day => $1::date) AS doc", [day]);

            assert.deepEqual(first.doc, {
                day,
                activeUsers: 1,
                activeUsers7d: 2,
                activeUsers30d: 3,
            });

            const [second] = await tx.unsafe("SELECT upsert_site_daily_stats(_day => $1::date) AS doc", [day]);

            assert.deepEqual(second.doc, first.doc);

            const [count] = await tx`
                SELECT count(*)::integer AS n
                FROM site_daily_stats
                WHERE day = ${day}::date
            `;
            assert.equal(count.n, 1);
        });
    },
);

test("get_stats_page_data returns the three periods and daily creation counts", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const [dayRows] = await tx`
                SELECT
                    to_char((now() AT TIME ZONE 'Europe/Paris')::date - 1, 'YYYY-MM-DD') AS yesterday,
                    to_char((now() AT TIME ZONE 'Europe/Paris')::date, 'YYYY-MM-DD') AS today
            `;
        const { yesterday, today } = dayRows;
        const newUser = await createUser(tx, {
            createdAt: `${yesterday}T12:00:00Z`,
        });
        const todayUser = await createUser(tx);
        await recordLastSeen(tx, todayUser, today, "1 minute");

        await tx`
                INSERT INTO invitations (inviter_user_id, created_at)
                VALUES
                    (${newUser}, ${`${yesterday}T12:00:00Z`}::timestamptz),
                    (${newUser}, now())
            `;

        const [row] = await tx`SELECT get_stats_page_data() AS data`;
        const data = row.data;

        assert.equal(data.daily.length, 30);
        assert.equal(data.weekly.length, 12);
        assert.equal(data.monthly.length, 6);
        assert.equal(data.daily.at(-1).day, today);

        const dayKey = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Europe/Paris",
        }).format(new Date(`${yesterday}T12:00:00Z`));
        const entry = data.daily.find((point) => point.day === dayKey);

        assert.equal(entry.newUsers >= 1, true);
        assert.equal(entry.invitationsSent >= 1, true);

        const todayEntry = data.daily.at(-1);
        assert.equal(todayEntry.activeUsers >= 1, true);
        assert.equal(todayEntry.newUsers >= 1, true);
        assert.equal(todayEntry.invitationsSent >= 1, true);
        assert.equal(data.totals.activeUsersToday >= 1, true);
    });
});

test.after(async () => {
    await sql?.end({ timeout: 5 });
});
