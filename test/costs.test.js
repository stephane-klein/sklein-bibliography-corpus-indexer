import assert from "node:assert/strict";
import test from "node:test";

import { planCost } from "../src/lib/server/costs.js";

test("plans the cost of an embedding call when output prices are absent", () => {
    const cost = planCost({
        inputTokens: 1000,
        outputTokens: 0,
        cachedInputTokens: 0,
        price: {
            price_per_million_input_usd: 0.06,
            price_per_million_output_usd: null,
            price_per_million_cached_input_usd: null,
        },
    });

    assert.deepEqual(cost, {
        amountUsd: 0.00006,
        billingBasis: "list_price",
        pricePerMillionInputUsd: 0.06,
        pricePerMillionOutputUsd: null,
        pricePerMillionCachedInputUsd: null,
        pricePerAudioMinuteUsd: null,
        missingPrice: false,
    });
});

test("plans the cost from input, output and cached input tokens", () => {
    const cost = planCost({
        inputTokens: 1_000_000,
        outputTokens: 2_000_000,
        cachedInputTokens: 500_000,
        price: {
            price_per_million_input_usd: 1.5,
            price_per_million_output_usd: 3,
            price_per_million_cached_input_usd: 0.2,
        },
        billingBasis: "batch",
    });

    assert.equal(cost.amountUsd, 7.6);
    assert.equal(cost.billingBasis, "batch");
    assert.equal(cost.missingPrice, false);
});

test("returns a null amount when a required price is missing", () => {
    const missingAllPrices = planCost({
        inputTokens: 1000,
        price: null,
    });
    const missingOutputPrice = planCost({
        inputTokens: 1000,
        outputTokens: 5,
        price: {
            price_per_million_input_usd: 0.06,
            price_per_million_output_usd: null,
            price_per_million_cached_input_usd: null,
        },
    });

    assert.equal(missingAllPrices.amountUsd, null);
    assert.equal(missingAllPrices.missingPrice, true);
    assert.equal(missingOutputPrice.amountUsd, null);
    assert.equal(missingOutputPrice.missingPrice, true);
    assert.equal(missingOutputPrice.pricePerMillionInputUsd, 0.06);
});

test("returns zero when the call has no tokens and a price exists", () => {
    const cost = planCost({
        price: {
            price_per_million_input_usd: 0.06,
            price_per_million_output_usd: null,
            price_per_million_cached_input_usd: null,
        },
    });

    assert.equal(cost.amountUsd, 0);
    assert.equal(cost.missingPrice, false);
});

test("rejects invalid token counts and billing bases", () => {
    assert.throws(() => planCost({ inputTokens: -1 }), /non-negative integers/);
    assert.throws(() => planCost({ inputTokens: 1.5 }), /non-negative integers/);
    assert.throws(() => planCost({ billingBasis: "free" }), /list_price or batch/);
});

test("plans the cost of a transcription from the audio duration", () => {
    const cost = planCost({ audioSeconds: 3957, price: { price_per_audio_minute_usd: 0.0035 } });

    assert.equal(cost.amountUsd, 0.230825);
    assert.equal(cost.pricePerAudioMinuteUsd, 0.0035);
    assert.equal(cost.missingPrice, false);
});

test("returns a null amount when the audio price is missing", () => {
    const cost = planCost({ audioSeconds: 60, price: { price_per_million_input_usd: 1 } });

    assert.equal(cost.amountUsd, null);
    assert.equal(cost.missingPrice, true);
});

test("rejects an invalid audio duration", () => {
    assert.throws(() => planCost({ audioSeconds: -1 }), /non-negative number/);
    assert.throws(() => planCost({ audioSeconds: Number.NaN }), /non-negative number/);
});
