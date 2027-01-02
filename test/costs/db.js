import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { generateId } from "../../src/lib/server/auth/index.js";

const hasDatabase = Boolean(process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL);
const { sql } = hasDatabase ? await import("../../src/lib/server/pg.js") : { sql: null };
const { recordCostEntry } = hasDatabase ? await import("../../src/lib/server/costs.js") : { recordCostEntry: null };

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
    const userId = generateId();

    await tx`
        INSERT INTO users (id, email, display_name)
        VALUES (${userId}, ${`${userId}@example.com`}, 'Cost Tester')
    `;

    return userId;
}

test.after(async () => {
    await sql?.end({ timeout: 5 });
});

function sourceSha(seed) {
    return `sha256:${createHash("sha256").update(seed).digest("hex")}`;
}

async function createImport(tx) {
    const [sequence] = await tx`SELECT nextval(pg_get_serial_sequence('imports', 'id'))::text AS id`;
    const suffix = generateId();
    await tx.unsafe(
        `SELECT create_import_with_stages(
            _import_id => $1::bigint,
            _owner_user_id => $2::text,
            _source_file_name => $3::text,
            _source_content_type => $4::text,
            _source_byte_size => $5::bigint,
            _source_sha256 => $6::text,
            _source_object_key => $7::text
        ) AS data`,
        [
            sequence.id,
            null,
            "cost-test.epub",
            "application/epub+zip",
            1234,
            sourceSha(suffix),
            `imports/${sequence.id}/source/cost-test.epub`,
        ],
    );
    const rootSlug = `cost-test-${sequence.id}`;

    await tx`
        UPDATE imports
        SET title = 'Cost Test Import', root_slug = ${rootSlug}
        WHERE id = ${sequence.id}::bigint
    `;
    const stages = await tx`
        SELECT stage, id::text AS id
        FROM import_stages
        WHERE import_id = ${sequence.id}::bigint
        ORDER BY position
    `;

    return {
        importId: sequence.id,
        rootSlug,
        stageId: stages.find((stage) => stage.stage === "metadata").id,
        secondStageId: stages.find((stage) => stage.stage === "markdown").id,
    };
}

async function insertCostEntry(
    tx,
    {
        userId = null,
        importId = null,
        stageId = null,
        origin = "import",
        operation = "embedding",
        provider,
        model,
        billingBasis = "list_price",
        inputTokens = 0,
        outputTokens = 0,
        cachedInputTokens = 0,
        amountUsd,
        createdAt,
    },
) {
    const [row] = await tx`
        INSERT INTO cost_entries (
            user_id,
            import_id,
            stage_id,
            origin,
            operation,
            provider,
            model,
            input_tokens,
            output_tokens,
            cached_input_tokens,
            billing_basis,
            amount_usd,
            created_at
        )
        VALUES (
            ${userId},
            ${importId},
            ${stageId},
            ${origin},
            ${operation},
            ${provider},
            ${model},
            ${inputTokens},
            ${outputTokens},
            ${cachedInputTokens},
            ${billingBasis},
            ${amountUsd},
            ${createdAt}::timestamptz
        )
        RETURNING id::text AS id
    `;

    return row.id;
}

test("recordCostEntry freezes the price and attributes the user", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const userId = await createUser(tx);
        const entry = await recordCostEntry(
            {
                userId,
                origin: "web_search",
                operation: "embedding",
                provider: "voyage",
                model: "voyage-4",
                inputTokens: 1000,
            },
            { db: tx },
        );

        assert.equal(entry.amountUsd, 0.00006);
        assert.equal(entry.pricePerMillionInputUsd, 0.06);
        assert.equal(entry.missingPrice, false);

        const [row] = await tx`
            SELECT
                user_id,
                origin,
                operation,
                provider,
                model,
                input_tokens,
                output_tokens,
                cached_input_tokens,
                price_per_million_input_usd,
                price_per_million_output_usd,
                price_per_million_cached_input_usd,
                billing_basis,
                amount_usd
            FROM cost_entries
            WHERE id = ${entry.id}::bigint
        `;

        assert.equal(row.user_id, userId);
        assert.equal(row.origin, "web_search");
        assert.equal(row.operation, "embedding");
        assert.equal(row.provider, "voyage");
        assert.equal(row.model, "voyage-4");
        assert.equal(row.input_tokens, 1000);
        assert.equal(row.output_tokens, 0);
        assert.equal(row.cached_input_tokens, 0);
        assert.equal(Number(row.price_per_million_input_usd), 0.06);
        assert.equal(row.price_per_million_output_usd, null);
        assert.equal(row.price_per_million_cached_input_usd, null);
        assert.equal(row.billing_basis, "list_price");
        assert.equal(Number(row.amount_usd), 0.00006);
    });
});

test("recordCostEntry keeps the frozen price after a model price change", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const suffix = generateId();
        const provider = `test-cost-${suffix}`;
        const model = "frozen-model";

        await tx`
            INSERT INTO model_prices (
                provider,
                model,
                billing_basis,
                price_per_million_input_usd,
                source
            )
            VALUES (${provider}, ${model}, 'list_price', 2, 'litellm')
        `;

        const first = await recordCostEntry(
            {
                origin: "mcp",
                operation: "embedding",
                provider,
                model,
                inputTokens: 1000,
            },
            { db: tx },
        );

        await tx`
            UPDATE model_prices
            SET price_per_million_input_usd = 4
            WHERE provider = ${provider}
              AND model = ${model}
              AND billing_basis = 'list_price'
        `;

        const second = await recordCostEntry(
            {
                origin: "mcp",
                operation: "embedding",
                provider,
                model,
                inputTokens: 1000,
            },
            { db: tx },
        );

        assert.equal(first.amountUsd, 0.002);
        assert.equal(second.amountUsd, 0.004);

        const [firstRow] = await tx`
            SELECT price_per_million_input_usd, amount_usd
            FROM cost_entries
            WHERE id = ${first.id}::bigint
        `;

        assert.equal(Number(firstRow.price_per_million_input_usd), 2);
        assert.equal(Number(firstRow.amount_usd), 0.002);
    });
});

test("recordCostEntry writes a null amount when no price exists", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const suffix = generateId();
        const provider = `test-missing-${suffix}`;
        const entry = await recordCostEntry(
            {
                origin: "admin_embeddings",
                operation: "embedding",
                provider,
                model: "unknown-model",
                inputTokens: 1000,
            },
            { db: tx },
        );

        assert.equal(entry.amountUsd, null);
        assert.equal(entry.pricePerMillionInputUsd, null);
        assert.equal(entry.missingPrice, true);

        const [row] = await tx`
            SELECT user_id, price_per_million_input_usd, amount_usd
            FROM cost_entries
            WHERE id = ${entry.id}::bigint
        `;

        assert.equal(row.user_id, null);
        assert.equal(row.price_per_million_input_usd, null);
        assert.equal(row.amount_usd, null);
    });
});

test("get_costs_page_data aggregates totals, groups, unknown amounts and lines", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const [beforeRow] = await tx.unsafe(
            `SELECT get_costs_page_data(_limit => $1::int, _offset => $2::int) AS data`,
            [2, 0],
        );
        const before = beforeRow.data;
        const userA = await createUser(tx);
        const userB = await createUser(tx);
        const createdImport = await createImport(tx);
        const provider = `test-cost-${generateId()}`;

        const entry1 = await insertCostEntry(tx, {
            userId: userA,
            importId: createdImport.importId,
            stageId: createdImport.stageId,
            provider,
            model: "test-model-a",
            inputTokens: 100,
            outputTokens: 20,
            cachedInputTokens: 5,
            amountUsd: 0.5,
            createdAt: "2099-01-02T23:30:00Z",
        });
        const entry2 = await insertCostEntry(tx, {
            userId: userA,
            importId: createdImport.importId,
            stageId: createdImport.secondStageId,
            operation: "toc_review",
            provider,
            model: "test-model-a",
            inputTokens: 110,
            outputTokens: 30,
            cachedInputTokens: 6,
            amountUsd: 0.25,
            createdAt: "2099-01-03T10:00:00Z",
        });
        const entry3 = await insertCostEntry(tx, {
            userId: userB,
            origin: "web_search",
            operation: "embedding",
            provider,
            model: "test-model-b",
            billingBasis: "batch",
            inputTokens: 200,
            outputTokens: 40,
            cachedInputTokens: 7,
            amountUsd: 0.125,
            createdAt: "2099-01-04T10:00:00Z",
        });
        const entry4 = await insertCostEntry(tx, {
            userId: null,
            importId: createdImport.importId,
            stageId: createdImport.stageId,
            origin: "mcp",
            operation: "markdown_clean",
            provider,
            model: "test-model-a",
            inputTokens: 120,
            outputTokens: 40,
            cachedInputTokens: 7,
            amountUsd: null,
            createdAt: "2099-01-04T11:00:00Z",
        });

        const [afterRow] = await tx.unsafe(
            `SELECT get_costs_page_data(_limit => $1::int, _offset => $2::int) AS data`,
            [2, 0],
        );
        const after = afterRow.data;

        assert.equal(after.totals.entries - before.totals.entries, 4);
        assert.equal(after.totals.unknown_entries - before.totals.unknown_entries, 1);
        assert.ok(Math.abs(after.totals.amount_usd - before.totals.amount_usd - 0.875) < 1e-9);

        const dayJan3 = after.daily.find((row) => row.day === "2099-01-03");
        assert.deepEqual(dayJan3, {
            day: "2099-01-03",
            amount_usd: 0.75,
            entries: 2,
            unknown_entries: 0,
        });
        assert.deepEqual(
            after.daily.find((row) => row.day === "2099-01-04"),
            {
                day: "2099-01-04",
                amount_usd: 0.125,
                entries: 2,
                unknown_entries: 1,
            },
        );

        const modelA = after.models.find(
            (row) => row.provider === provider && row.model === "test-model-a" && row.billing_basis === "list_price",
        );
        assert.deepEqual(modelA, {
            provider,
            model: "test-model-a",
            billing_basis: "list_price",
            amount_usd: 0.75,
            entries: 3,
            unknown_entries: 1,
            input_tokens: 330,
            output_tokens: 90,
            cached_input_tokens: 18,
            audio_seconds: 0,
        });
        const modelB = after.models.find(
            (row) => row.provider === provider && row.model === "test-model-b" && row.billing_basis === "batch",
        );
        assert.equal(modelB.amount_usd, 0.125);
        assert.equal(modelB.entries, 1);
        assert.equal(modelB.unknown_entries, 0);

        const importGroup = after.imports.find((row) => row.import_id === createdImport.importId);
        assert.deepEqual(importGroup, {
            import_id: createdImport.importId,
            title: "Cost Test Import",
            root_slug: createdImport.rootSlug,
            amount_usd: 0.75,
            entries: 3,
            unknown_entries: 1,
        });

        const baselineNoImport = before.imports.find((row) => row.import_id === null) ?? {
            amount_usd: 0,
            entries: 0,
            unknown_entries: 0,
        };
        const noImport = after.imports.find((row) => row.import_id === null);
        assert.equal(noImport.entries - baselineNoImport.entries, 1);
        assert.ok(Math.abs(noImport.amount_usd - baselineNoImport.amount_usd - 0.125) < 1e-9);

        const userAGroup = after.users.find((row) => row.user_id === userA);
        assert.equal(userAGroup.amount_usd, 0.75);
        assert.equal(userAGroup.entries, 2);
        assert.equal(userAGroup.unknown_entries, 0);
        const userBGroup = after.users.find((row) => row.user_id === userB);
        assert.equal(userBGroup.amount_usd, 0.125);
        assert.equal(userBGroup.entries, 1);

        const baselineUnknownUser = before.users.find((row) => row.user_id === null) ?? {
            amount_usd: 0,
            entries: 0,
            unknown_entries: 0,
        };
        const unknownUser = after.users.find((row) => row.user_id === null);
        assert.equal(unknownUser.entries - baselineUnknownUser.entries, 1);
        assert.equal(unknownUser.unknown_entries - baselineUnknownUser.unknown_entries, 1);
        assert.ok(Math.abs(unknownUser.amount_usd - baselineUnknownUser.amount_usd) < 1e-9);

        assert.equal(after.lines_total - before.lines_total, 4);
        assert.deepEqual(
            after.lines.map((line) => line.id),
            [entry4, entry3],
        );
        assert.deepEqual(after.lines[0], {
            id: entry4,
            created_at: "2099-01-04T11:00:00Z",
            user_id: null,
            email: null,
            display_name: null,
            import_id: createdImport.importId,
            import_title: "Cost Test Import",
            root_slug: createdImport.rootSlug,
            stage: "metadata",
            origin: "mcp",
            operation: "markdown_clean",
            provider,
            model: "test-model-a",
            billing_basis: "list_price",
            input_tokens: 120,
            output_tokens: 40,
            cached_input_tokens: 7,
            audio_seconds: 0,
            amount_usd: null,
        });
        assert.equal(after.lines[1].id, entry3);
        assert.equal(after.lines[1].import_id, null);
        assert.equal(after.lines[1].billing_basis, "batch");

        const [page2Row] = await tx.unsafe(
            `SELECT get_costs_page_data(_limit => $1::int, _offset => $2::int) AS data`,
            [2, 2],
        );
        assert.deepEqual(
            page2Row.data.lines.map((line) => line.id),
            [entry2, entry1],
        );
    });
});

test("records a transcription with its audio duration and shows it", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const provider = `test-audio-${generateId()}`;

        await tx`
            INSERT INTO model_prices (provider, model, price_per_audio_minute_usd, source)
            VALUES (${provider}, 'transcribe', 0.0035, 'litellm')
        `;

        const entry = await recordCostEntry(
            { origin: "import", operation: "transcription", provider, model: "transcribe", audioSeconds: 90.5 },
            { db: tx },
        );
        const [stored] = await tx`
            SELECT audio_seconds, price_per_audio_minute_usd, amount_usd
            FROM cost_entries
            WHERE id = ${entry.id}::bigint
        `;
        const [{ data }] = await tx`SELECT get_costs_page_data() AS data`;

        assert.equal(entry.amountUsd, 0.00527917);
        assert.equal(Number(stored.audio_seconds), 90.5);
        assert.equal(Number(stored.price_per_audio_minute_usd), 0.0035);
        assert.equal(Number(stored.amount_usd), 0.00527917);
        assert.equal(data.models.find((row) => row.provider === provider).audio_seconds, 90.5);
        assert.equal(data.lines.find((line) => line.id === entry.id).audio_seconds, 90.5);
    });
});
