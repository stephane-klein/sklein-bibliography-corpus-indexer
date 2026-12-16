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

function usageConfig() {
    const raw = {
        revision: "2026-12-17T12:00:00Z",
        consents: [
            {
                id: "usage_visibility",
                version: 1,
                kind: "single_choice",
                required: false,
                default: "none",
                title: { en: "Usage", fr: "Usage" },
                description: { en: "Share usage.", fr: "Partager l'usage." },
                options: [
                    { id: "detailed", label: { en: "Detailed", fr: "Détaillé" } },
                    { id: "none", label: { en: "Nothing", fr: "Rien" } },
                ],
            },
        ],
    };
    const result = parseConsentConfig(yaml.dump(raw), { locales: ["en", "fr"] });

    if (!result.ok) {
        throw new Error(`Invalid usage config: ${JSON.stringify(result.errors)}`);
    }

    return result.config;
}

async function syncConfig(tx, config) {
    const [current] = await tx.unsafe("SELECT get_consent_config() AS data");
    const merged = mergeConsentAvailability(config, current.data?.document ?? null, config.revision);

    await tx.unsafe(
        `SELECT sync_consent_config(
            _revision => $1::timestamptz,
            _fingerprint => $2::text,
            _document => $3::text::jsonb
        ) AS data`,
        [config.revision, config.fingerprint, JSON.stringify(merged)],
    );
}

async function answerUsage(tx, userId, config, optionId) {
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
        )
        VALUES (
            ${userId},
            'usage_visibility',
            ${consent.version},
            ${consent.contentFingerprint},
            ${config.revision},
            'single_choice',
            NULL,
            ${optionId}
        )
    `;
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

test("get_stats_page_data returns the selected period and daily creation counts", { skip: !hasDatabase }, async () => {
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

        const [row] = await tx.unsafe("SELECT get_stats_page_data(_days => $1::int) AS data", [30]);
        const data = row.data;

        assert.equal(data.daily.length, 30);
        assert.equal(data.weekly, undefined);
        assert.equal(data.monthly, undefined);
        assert.equal(data.daily.at(-1).day, today);
        assert.equal(data.totals.activeUsersPeriod >= 1, true);

        const [weekRow] = await tx.unsafe("SELECT get_stats_page_data(_days => $1::int) AS data", [7]);
        const [quarterRow] = await tx.unsafe("SELECT get_stats_page_data(_days => $1::int) AS data", [90]);

        assert.equal(weekRow.data.daily.length, 7);
        assert.equal(quarterRow.data.daily.length, 90);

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

test("record_document_access increments daily counters per slug and channel", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const slug = `stats-access-${generateId()}`;

        await tx.unsafe(
            "SELECT record_document_access(_node_slug => $1::text, _channel => $2::text, _user_id => $3::text)",
            [slug, "page", null],
        );
        await tx.unsafe(
            "SELECT record_document_access(_node_slug => $1::text, _channel => $2::text, _user_id => $3::text)",
            [slug, "page", null],
        );
        await tx.unsafe(
            "SELECT record_document_access(_node_slug => $1::text, _channel => $2::text, _user_id => $3::text)",
            [slug, "markdown", null],
        );

        const rows = await tx`
                SELECT channel, access_count
                  FROM document_access_daily_stats
                 WHERE node_slug = ${slug}
                 ORDER BY channel
            `;

        assert.deepEqual(
            rows.map((row) => ({ channel: row.channel, count: row.access_count })),
            [
                { channel: "markdown", count: 1 },
                { channel: "page", count: 2 },
            ],
        );
    });
});

test(
    "record_document_reading accepts valid durations and ignores out of range values",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const slug = `stats-reading-${generateId()}`;

            const [valid] = await tx.unsafe(
                "SELECT record_document_reading(_node_slug => $1::text, _seconds => $2::int, _user_id => $3::text) AS recorded",
                [slug, 120, null],
            );
            const [zero] = await tx.unsafe(
                "SELECT record_document_reading(_node_slug => $1::text, _seconds => $2::int, _user_id => $3::text) AS recorded",
                [slug, 0, null],
            );
            const [tooLong] = await tx.unsafe(
                "SELECT record_document_reading(_node_slug => $1::text, _seconds => $2::int, _user_id => $3::text) AS recorded",
                [slug, 7201, null],
            );

            assert.equal(valid.recorded, true);
            assert.equal(zero.recorded, false);
            assert.equal(tooLong.recorded, false);

            const [row] = await tx`
            SELECT read_seconds, reading_sessions
              FROM document_reading_daily_stats
             WHERE node_slug = ${slug}
        `;

            assert.equal(row.read_seconds, 120);
            assert.equal(row.reading_sessions, 1);
        });
    },
);

test("usage counters store a user only when usage_visibility is detailed", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const config = usageConfig();
        await syncConfig(tx, config);
        const userId = await createUser(tx);
        const slug = `stats-consent-${generateId()}`;

        await answerUsage(tx, userId, config, "detailed");

        await tx.unsafe(
            "SELECT record_document_access(_node_slug => $1::text, _channel => $2::text, _user_id => $3::text)",
            [slug, "page", userId],
        );
        await tx.unsafe(
            "SELECT record_document_reading(_node_slug => $1::text, _seconds => $2::int, _user_id => $3::text)",
            [slug, 120, userId],
        );
        await tx.unsafe(
            `SELECT record_manual_search(
                _user_id => $1::text,
                _mode => $2::text,
                _filter_authors => $3::boolean,
                _filter_title => $4::boolean,
                _filter_kind => $5::boolean,
                _content_scope => $6::text,
                _result_count => $7::int,
                _duration_ms => $8::int
            )`,
            [userId, "keywords", false, false, false, "sources", 12, 80],
        );

        const [accessRow] = await tx`
            SELECT access_count
              FROM user_document_access_daily_stats
             WHERE user_id = ${userId}
        `;
        const [readingRow] = await tx`
            SELECT read_seconds, reading_sessions
              FROM user_document_reading_daily_stats
             WHERE user_id = ${userId}
        `;
        const [searchRow] = await tx`
            SELECT user_id
              FROM documents_search_events
             WHERE user_id = ${userId}
        `;

        assert.equal(accessRow.access_count, 1);
        assert.equal(readingRow.read_seconds, 120);
        assert.equal(readingRow.reading_sessions, 1);
        assert.equal(searchRow.user_id, userId);

        await answerUsage(tx, userId, config, "none");

        const [accessCount] = await tx`
            SELECT count(*)::integer AS n
              FROM user_document_access_daily_stats
             WHERE user_id = ${userId}
        `;
        const [readingCount] = await tx`
            SELECT count(*)::integer AS n
              FROM user_document_reading_daily_stats
             WHERE user_id = ${userId}
        `;
        const [searchCount] = await tx`
            SELECT count(*)::integer AS n
              FROM documents_search_events
             WHERE user_id = ${userId}
        `;

        assert.equal(accessCount.n, 0);
        assert.equal(readingCount.n, 0);
        assert.equal(searchCount.n, 0);
    });
});

test("get_stats_page_data returns search, MCP and document usage counters", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const [beforeRow] = await tx.unsafe("SELECT get_stats_page_data(_days => $1::int) AS data", [30]);
        const before = beforeRow.data;

        const slug = `stats-page-${generateId()}`;
        const title = "Document de test des statistiques";
        const [node] = await tx`
            INSERT INTO hierarchical_content_nodes (slug, title, markdown_source_file_estimate_token_count)
            VALUES (${slug}, ${title}, 0)
            RETURNING id, nanoid
        `;
        const userId = await createUser(tx);

        await tx`
            INSERT INTO documents_search_events (
                user_id,
                mode,
                filter_authors,
                filter_title,
                filter_kind,
                content_scope,
                result_count,
                duration_ms
            )
            VALUES
                (${userId}, 'keywords', false, false, false, 'sources', 0, 100),
                (${userId}, 'semantic', false, true, false, 'all', 3, 200),
                (NULL, 'filters', true, false, false, 'derivatives', 10, 300)
        `;

        await tx`
            INSERT INTO mcp_access_log (
                tool_name,
                user_id,
                query,
                success,
                error_stage,
                duration_ms,
                embedding_cost_usd,
                result_count
            )
            VALUES
                ('semanticSearch', ${userId}, 'test', true, NULL, 400, 0.25, 0),
                ('readDocument', ${userId}, ${node.nanoid}, false, 'validation', 20, 0, NULL)
        `;

        await tx`
            INSERT INTO document_access_daily_stats (node_slug, day, channel, access_count)
            VALUES
                (${slug}, (now() AT TIME ZONE 'Europe/Paris')::date, 'page', 1000000),
                (${slug}, (now() AT TIME ZONE 'Europe/Paris')::date, 'markdown', 2)
        `;

        await tx`
            INSERT INTO document_reading_daily_stats (node_slug, day, read_seconds, reading_sessions)
            VALUES (${slug}, (now() AT TIME ZONE 'Europe/Paris')::date, 600, 2)
        `;

        await tx`
            INSERT INTO user_document_access_daily_stats (user_id, day, channel, access_count)
            VALUES (${userId}, (now() AT TIME ZONE 'Europe/Paris')::date, 'page', 1000000)
        `;

        await tx`
            INSERT INTO user_document_reading_daily_stats (user_id, day, read_seconds, reading_sessions)
            VALUES (${userId}, (now() AT TIME ZONE 'Europe/Paris')::date, 600, 2)
        `;

        const [afterRow] = await tx.unsafe("SELECT get_stats_page_data(_days => $1::int) AS data", [30]);
        const after = afterRow.data;

        assert.equal(after.search.totals.searches - before.search.totals.searches, 3);
        assert.equal(after.search.totals.semanticSearches - before.search.totals.semanticSearches, 1);
        assert.equal(after.search.totals.filterSearches - before.search.totals.filterSearches, 1);
        assert.equal(after.search.totals.zeroResultSearches - before.search.totals.zeroResultSearches, 1);
        assert.equal(after.search.totals.filterAuthors - before.search.totals.filterAuthors, 1);
        assert.equal(after.search.totals.filterTitle - before.search.totals.filterTitle, 1);
        assert.equal(after.search.totals.resultBuckets.zero - before.search.totals.resultBuckets.zero, 1);
        assert.equal(after.search.totals.resultBuckets.oneToFive - before.search.totals.resultBuckets.oneToFive, 1);
        assert.equal(after.search.totals.resultBuckets.sixToTwenty - before.search.totals.resultBuckets.sixToTwenty, 1);
        assert.equal(after.search.daily.length, 30);
        assert.equal(after.search.daily.at(-1).semantic >= 1, true);
        assert.equal(after.search.daily.at(-1).filters >= 1, true);
        assert.equal(after.search.totals.activeAccounts - before.search.totals.activeAccounts, 1);
        assert.equal(after.search.deciles.accounts - before.search.deciles.accounts, 1);
        assert.equal(after.search.deciles.totalActions - before.search.deciles.totalActions, 2);

        assert.equal(after.mcp.totals.calls - before.mcp.totals.calls, 2);
        assert.equal(after.mcp.totals.successCalls - before.mcp.totals.successCalls, 1);
        assert.equal(after.mcp.totals.errorCalls - before.mcp.totals.errorCalls, 1);
        assert.equal(after.mcp.totals.validationErrors - before.mcp.totals.validationErrors, 1);
        assert.equal(after.mcp.totals.zeroResultSearches - before.mcp.totals.zeroResultSearches, 1);
        assert.equal(after.mcp.daily.length, 30);
        assert.equal(
            after.mcp.tools.some((tool) => tool.tool === "semanticSearch"),
            true,
        );
        assert.equal(after.mcp.deciles.accounts - before.mcp.deciles.accounts, 1);
        assert.equal(after.mcp.deciles.totalActions - before.mcp.deciles.totalActions, 2);

        assert.equal(after.documents.totals.accesses - before.documents.totals.accesses, 1000002);
        assert.equal(after.documents.totals.pageAccesses - before.documents.totals.pageAccesses, 1000000);
        assert.equal(after.documents.totals.markdownDownloads - before.documents.totals.markdownDownloads, 2);
        assert.equal(after.documents.totals.downloads - before.documents.totals.downloads, 2);
        assert.equal(after.documents.totals.distinctDocuments - before.documents.totals.distinctDocuments, 1);
        assert.equal(after.documents.totals.readSeconds - before.documents.totals.readSeconds, 600);
        assert.equal(after.documents.totals.readingSessions - before.documents.totals.readingSessions, 2);
        assert.equal(after.documents.daily.length, 30);
        assert.equal(after.documents.daily.at(-1).page >= 1000000, true);
        assert.equal(after.documents.topDocuments, undefined);
        assert.equal(after.documents.totals.activeAccounts - before.documents.totals.activeAccounts, 1);
        assert.equal(after.documents.totals.readingActiveAccounts - before.documents.totals.readingActiveAccounts, 1);
        assert.equal(
            after.documents.deciles.access.totalActions - before.documents.deciles.access.totalActions,
            1000000,
        );
        assert.equal(after.documents.deciles.reading.totalActions - before.documents.deciles.reading.totalActions, 600);
    });
});

test.after(async () => {
    await sql?.end({ timeout: 5 });
});
