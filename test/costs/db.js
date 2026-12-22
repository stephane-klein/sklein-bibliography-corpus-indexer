import assert from "node:assert/strict";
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
