import assert from "node:assert/strict";
import test from "node:test";

const hasDatabase = Boolean(process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL);
const adminToken = process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_ADMIN_TOKEN;
const { sql } = hasDatabase ? await import("../../src/lib/server/pg.js") : { sql: null };
const { getModelPrice, upsertModelPrices } = hasDatabase
    ? await import("../../src/lib/server/model-prices.js")
    : { getModelPrice: null, upsertModelPrices: null };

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

test.after(async () => {
    await sql?.end({ timeout: 5 });
});

test("seeds the Voyage prices as manual rows", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const rows = await tx`
            SELECT provider, model, billing_basis, price_per_million_input_usd, source
            FROM model_prices
            WHERE provider = 'voyage'
              AND billing_basis = 'list_price'
              AND model IN ('voyage-4', 'voyage-4-lite')
            ORDER BY model
        `;

        assert.equal(rows.length, 2);
        assert.equal(rows[0].model, "voyage-4");
        assert.equal(Number(rows[0].price_per_million_input_usd), 0.06);
        assert.equal(rows[0].source, "manual");
        assert.equal(rows[1].model, "voyage-4-lite");
        assert.equal(Number(rows[1].price_per_million_input_usd), 0.02);
        assert.equal(rows[1].source, "manual");

        const price = await getModelPrice({ provider: "voyage", model: "voyage-4" }, { db: tx });

        assert.equal(price.price_per_million_input_usd, 0.06);
        assert.equal(price.price_per_million_output_usd, null);
    });
});

test(
    "enqueues one initial pricing refresh when token or audio prices are missing",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            await tx`DELETE FROM jobs WHERE kind = 'pricing.refresh'`;
            await tx`DELETE FROM model_prices WHERE source <> 'manual'`;

            const [first] = await tx`SELECT enqueue_initial_pricing_refresh()::text AS id`;
            assert.match(first.id, /^\d+$/);

            const [job] = await tx`
            SELECT kind, queue, payload, state
            FROM jobs
            WHERE id = ${first.id}::bigint
        `;
            assert.equal(job.kind, "pricing.refresh");
            assert.equal(job.queue, "pricing");
            assert.deepEqual(job.payload, {});
            assert.equal(job.state, "pending");

            const [second] = await tx`SELECT enqueue_initial_pricing_refresh()::text AS id`;
            assert.equal(second.id, null);

            await tx`
            UPDATE jobs
               SET state = 'succeeded',
                   finished_at = now()
             WHERE id = ${first.id}::bigint
        `;
            await tx`
            INSERT INTO model_prices (
                provider,
                model,
                billing_basis,
                price_per_million_input_usd,
                price_per_million_output_usd,
                price_per_million_cached_input_usd,
                source
            )
            VALUES ('test', 'initial-refresh', 'list_price', 1, 2, null, 'models.dev')
        `;

            const [withoutAudioPrice] = await tx`SELECT enqueue_initial_pricing_refresh()::text AS id`;
            assert.match(withoutAudioPrice.id, /^\d+$/);

            await tx`DELETE FROM jobs WHERE id = ${withoutAudioPrice.id}::bigint`;
            await upsertModelPrices(
                [
                    {
                        provider: "test",
                        model: "initial-audio",
                        billing_basis: "list_price",
                        price_per_audio_minute_usd: 0.0035,
                        source: "litellm",
                    },
                ],
                { db: tx },
            );

            const [withBothPrices] = await tx`SELECT enqueue_initial_pricing_refresh()::text AS id`;
            assert.equal(withBothPrices.id, null);
            assert.equal(
                (await getModelPrice({ provider: "test", model: "initial-audio" }, { db: tx }))
                    .price_per_audio_minute_usd,
                0.0035,
            );

            await tx`DELETE FROM model_prices WHERE model = 'initial-refresh'`;

            const [withoutTokenPrice] = await tx`SELECT enqueue_initial_pricing_refresh()::text AS id`;
            assert.match(withoutTokenPrice.id, /^\d+$/);
        });
    },
);

test("upsertModelPrices preserves manual rows and updates source rows", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const manualAttempt = await upsertModelPrices(
            [
                {
                    provider: "voyage",
                    model: "voyage-4",
                    billing_basis: "list_price",
                    price_per_million_input_usd: 9.99,
                    price_per_million_output_usd: null,
                    price_per_million_cached_input_usd: null,
                    source: "models.dev",
                },
            ],
            { db: tx },
        );

        assert.deepEqual(manualAttempt, { attempted: 1, upserted: 0, skipped_manual: 1 });
        assert.equal(
            (await getModelPrice({ provider: "voyage", model: "voyage-4" }, { db: tx })).price_per_million_input_usd,
            0.06,
        );

        const first = await upsertModelPrices(
            [
                {
                    provider: "test",
                    model: "test-model",
                    billing_basis: "list_price",
                    price_per_million_input_usd: 1.25,
                    price_per_million_output_usd: 2.5,
                    price_per_million_cached_input_usd: 0.25,
                    source: "litellm",
                },
            ],
            { db: tx },
        );

        assert.deepEqual(first, { attempted: 1, upserted: 1, skipped_manual: 0 });

        const updated = await upsertModelPrices(
            [
                {
                    provider: "test",
                    model: "test-model",
                    billing_basis: "list_price",
                    price_per_million_input_usd: 3.5,
                    price_per_million_output_usd: 7,
                    price_per_million_cached_input_usd: 1,
                    source: "models.dev",
                },
                {
                    provider: "test",
                    model: "test-model",
                    billing_basis: "batch",
                    price_per_million_input_usd: 1.75,
                    price_per_million_output_usd: 3.5,
                    price_per_million_cached_input_usd: 0.5,
                    source: "litellm",
                },
            ],
            { db: tx },
        );

        assert.deepEqual(updated, { attempted: 2, upserted: 2, skipped_manual: 0 });

        const price = await getModelPrice({ provider: "test", model: "test-model" }, { db: tx });
        const batchPrice = await getModelPrice(
            { provider: "test", model: "test-model", billingBasis: "batch" },
            { db: tx },
        );

        assert.equal(price.price_per_million_input_usd, 3.5);
        assert.equal(batchPrice.price_per_million_input_usd, 1.75);

        const [row] = await tx`
            SELECT source
            FROM model_prices
            WHERE provider = 'test'
              AND model = 'test-model'
              AND billing_basis = 'list_price'
        `;

        assert.equal(row.source, "models.dev");
    });
});

test(
    "POST /api/v1/admin/model-prices/refresh enqueues a refresh job",
    {
        skip: !hasDatabase || !adminToken || adminToken.length < 32,
    },
    async () => {
        const { POST } = await import("../../src/routes/(api)/api/v1/admin/model-prices/refresh/+server.js");
        let jobId = null;

        try {
            const response = await POST({
                request: new Request("http://localhost/api/v1/admin/model-prices/refresh", {
                    method: "POST",
                    headers: { Authorization: `Bearer ${adminToken}` },
                }),
                url: new URL("http://localhost/api/v1/admin/model-prices/refresh"),
            });

            assert.equal(response.status, 200);
            const body = await response.json();
            jobId = body.data.jobId;
            assert.match(jobId, /^\d+$/);

            const [job] = await sql`
            SELECT kind, queue, payload, state
            FROM jobs
            WHERE id = ${jobId}::bigint
        `;

            assert.equal(job.kind, "pricing.refresh");
            assert.equal(job.queue, "pricing");
            assert.deepEqual(job.payload, {});
            assert.equal(job.state, "pending");
        } finally {
            if (jobId) {
                await sql`DELETE FROM jobs WHERE id = ${jobId}::bigint`;
            }
        }
    },
);

test(
    "POST /api/v1/admin/model-prices/refresh refuses a missing token",
    {
        skip: !hasDatabase || !adminToken || adminToken.length < 32,
    },
    async () => {
        const { POST } = await import("../../src/routes/(api)/api/v1/admin/model-prices/refresh/+server.js");
        const response = await POST({
            request: new Request("http://localhost/api/v1/admin/model-prices/refresh", { method: "POST" }),
            url: new URL("http://localhost/api/v1/admin/model-prices/refresh"),
        });

        assert.equal(response.status, 401);
    },
);
