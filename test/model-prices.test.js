import assert from "node:assert/strict";
import test from "node:test";

import {
    mergePriceRows,
    normalizeLiteLlm,
    normalizeModelsDev,
    refreshModelPrices,
} from "../src/lib/server/model-prices.js";

function jsonResponse(data) {
    return new Response(JSON.stringify(data), {
        headers: { "content-type": "application/json" },
    });
}

test("normalizes models.dev prices per million tokens", () => {
    const rows = normalizeModelsDev({
        mistral: {
            models: {
                "mistral-5-nano": {
                    id: "mistral-5-nano",
                    cost: { input: 0.105, output: 0.3, cache_read: 0.0125 },
                },
                "no-price": { id: "no-price" },
            },
        },
        empty: { models: {} },
    });

    assert.deepEqual(rows, [
        {
            provider: "mistral",
            model: "mistral-5-nano",
            billing_basis: "list_price",
            price_per_million_input_usd: 0.105,
            price_per_million_output_usd: 0.3,
            price_per_million_cached_input_usd: 0.0125,
            source: "models.dev",
        },
    ]);
});

test("normalizes LiteLLM prices from per token to per million", () => {
    const rows = normalizeLiteLlm({
        "voyage/voyage-4": {
            litellm_provider: "voyage",
            input_cost_per_token: 6e-8,
            output_cost_per_token: 0,
        },
        "mistral/mistral-5-nano": {
            litellm_provider: "mistral",
            input_cost_per_token: 1.05e-7,
            output_cost_per_token: 3e-7,
            cache_read_input_token_cost: 1.25e-8,
            input_cost_per_token_batches: 5.25e-8,
            output_cost_per_token_batches: 1.5e-7,
            cache_read_input_token_cost_batches: 6.25e-9,
        },
        ignored: { mode: "chat" },
    });

    assert.deepEqual(rows, [
        {
            provider: "voyage",
            model: "voyage-4",
            billing_basis: "list_price",
            price_per_million_input_usd: 0.06,
            price_per_million_output_usd: 0,
            price_per_million_cached_input_usd: null,
            source: "litellm",
        },
        {
            provider: "mistral",
            model: "mistral-5-nano",
            billing_basis: "list_price",
            price_per_million_input_usd: 0.105,
            price_per_million_output_usd: 0.3,
            price_per_million_cached_input_usd: 0.0125,
            source: "litellm",
        },
        {
            provider: "mistral",
            model: "mistral-5-nano",
            billing_basis: "batch",
            price_per_million_input_usd: 0.0525,
            price_per_million_output_usd: 0.15,
            price_per_million_cached_input_usd: 0.00625,
            source: "litellm",
        },
    ]);
});

test("merges models.dev over LiteLLM for the same model and basis", () => {
    const modelsDevRows = normalizeModelsDev({
        mistral: {
            models: {
                "mistral-5-nano": { cost: { input: 0.2, output: 0.4 } },
            },
        },
    });
    const litellmRows = normalizeLiteLlm({
        "voyage/voyage-4": { litellm_provider: "voyage", input_cost_per_token: 6e-8 },
        "mistral/mistral-5-nano": {
            litellm_provider: "mistral",
            input_cost_per_token: 1.05e-7,
            input_cost_per_token_batches: 5.25e-8,
        },
    });

    const rows = mergePriceRows(modelsDevRows, litellmRows);
    const byKey = new Map(rows.map((row) => [`${row.provider}/${row.model}/${row.billing_basis}`, row]));

    assert.equal(byKey.size, 3);
    assert.equal(byKey.get("mistral/mistral-5-nano/list_price").source, "models.dev");
    assert.equal(byKey.get("mistral/mistral-5-nano/list_price").price_per_million_input_usd, 0.2);
    assert.equal(byKey.get("mistral/mistral-5-nano/batch").source, "litellm");
    assert.equal(byKey.get("voyage/voyage-4/list_price").source, "litellm");
});

test("refreshes both price sources and merges them", async () => {
    let savedRows = null;

    const result = await refreshModelPrices({
        fetchImpl: async (url) => {
            if (url.includes("models.dev")) {
                return jsonResponse({
                    mistral: { models: { "mistral-5-nano": { cost: { input: 0.105, output: 0.3 } } } },
                });
            }

            return jsonResponse({
                "voyage/voyage-4": { litellm_provider: "voyage", input_cost_per_token: 6e-8 },
            });
        },
        save: async (rows) => {
            savedRows = rows;

            return { attempted: rows.length, upserted: rows.length, skipped_manual: 0 };
        },
    });

    assert.equal(savedRows.length, 2);
    assert.deepEqual(result, {
        sources: { models_dev: 1, litellm: 1 },
        merged: 2,
        upserted: 2,
        skipped_manual: 0,
    });
});

test("keeps the successful source when the other fails", async () => {
    const result = await refreshModelPrices({
        fetchImpl: async (url) =>
            url.includes("models.dev")
                ? new Response("unavailable", { status: 503 })
                : jsonResponse({
                      "voyage/voyage-4": { litellm_provider: "voyage", input_cost_per_token: 6e-8 },
                  }),
        save: async (rows) => ({ attempted: rows.length, upserted: rows.length, skipped_manual: 0 }),
    });

    assert.deepEqual(result.sources, { models_dev: null, litellm: 1 });
    assert.equal(result.merged, 1);
});

test("fails when both price sources fail", async () => {
    await assert.rejects(
        () =>
            refreshModelPrices({
                fetchImpl: async () => new Response("unavailable", { status: 503 }),
                save: async () => {
                    throw new Error("save must not run");
                },
            }),
        /Could not fetch any model price source/,
    );
});
