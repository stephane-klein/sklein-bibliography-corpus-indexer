import { logger } from "#lib/server/logger.js";
import { getModelPrice } from "#lib/server/model-prices.js";
import { sql } from "#lib/server/pg.js";

const warnedMissingPrices = new Set();
const BILLING_BASES = ["list_price", "batch"];

function normalizeTokenCount(value) {
    if (value === undefined || value === null) return 0;

    const tokens = Number(value);

    if (!Number.isInteger(tokens) || tokens < 0) {
        throw new Error("Token counts must be non-negative integers");
    }

    return tokens;
}

function normalizeAudioSeconds(value) {
    const seconds = Number(value ?? 0);

    if (!Number.isFinite(seconds) || seconds < 0) {
        throw new Error("Audio seconds must be a non-negative number");
    }

    return seconds;
}

function roundUsd(value) {
    return Math.round(value * 1e8) / 1e8;
}

export function planCost({
    inputTokens = 0,
    outputTokens = 0,
    cachedInputTokens = 0,
    audioSeconds = 0,
    price = null,
    billingBasis = "list_price",
}) {
    if (!BILLING_BASES.includes(billingBasis)) {
        throw new Error("billingBasis must be list_price or batch");
    }

    const input = normalizeTokenCount(inputTokens);
    const output = normalizeTokenCount(outputTokens);
    const cached = normalizeTokenCount(cachedInputTokens);
    const audio = normalizeAudioSeconds(audioSeconds);
    const inputPrice = price?.price_per_million_input_usd ?? null;
    const outputPrice = price?.price_per_million_output_usd ?? null;
    const cachedPrice = price?.price_per_million_cached_input_usd ?? null;
    const audioPrice = price?.price_per_audio_minute_usd ?? null;
    const categories = [
        { quantity: input, price: inputPrice },
        { quantity: output, price: outputPrice },
        { quantity: cached, price: cachedPrice },
        { quantity: audio, price: audioPrice },
    ];
    const missingPrice =
        !price || categories.some(({ quantity, price: categoryPrice }) => quantity > 0 && categoryPrice === null);
    const amountUsd = missingPrice
        ? null
        : roundUsd(
              (input * (inputPrice ?? 0) + output * (outputPrice ?? 0) + cached * (cachedPrice ?? 0)) / 1_000_000 +
                  (audio / 60) * (audioPrice ?? 0),
          );

    return {
        amountUsd,
        billingBasis,
        pricePerMillionInputUsd: inputPrice,
        pricePerMillionOutputUsd: outputPrice,
        pricePerMillionCachedInputUsd: cachedPrice,
        pricePerAudioMinuteUsd: audioPrice,
        missingPrice,
    };
}

export async function recordCostEntry(
    {
        userId = null,
        importId = null,
        stageId = null,
        origin,
        operation,
        provider,
        model,
        inputTokens = 0,
        outputTokens = 0,
        cachedInputTokens = 0,
        audioSeconds = 0,
        billingBasis = "list_price",
    },
    { db = sql } = {},
) {
    if ([origin, operation, provider, model].some((value) => typeof value !== "string" || value.trim() === "")) {
        throw new Error("origin, operation, provider and model are required");
    }

    const input = normalizeTokenCount(inputTokens);
    const output = normalizeTokenCount(outputTokens);
    const cached = normalizeTokenCount(cachedInputTokens);
    const audio = normalizeAudioSeconds(audioSeconds);
    const price = await getModelPrice({ provider, model, billingBasis }, { db });
    const cost = planCost({
        inputTokens: input,
        outputTokens: output,
        cachedInputTokens: cached,
        audioSeconds: audio,
        price,
        billingBasis,
    });

    if (cost.missingPrice) {
        const warningKey = `${provider}/${model}/${billingBasis}`;

        if (!warnedMissingPrices.has(warningKey)) {
            warnedMissingPrices.add(warningKey);
            logger.warn(
                { provider, model, billingBasis },
                "No model price configured; recorded cost with amount_usd = NULL",
            );
        }
    }

    const [row] = await db`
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
            audio_seconds,
            price_per_million_input_usd,
            price_per_million_output_usd,
            price_per_million_cached_input_usd,
            price_per_audio_minute_usd,
            billing_basis,
            amount_usd
        )
        VALUES (
            ${userId},
            ${importId},
            ${stageId},
            ${origin},
            ${operation},
            ${provider},
            ${model},
            ${input},
            ${output},
            ${cached},
            ${audio},
            ${cost.pricePerMillionInputUsd},
            ${cost.pricePerMillionOutputUsd},
            ${cost.pricePerMillionCachedInputUsd},
            ${cost.pricePerAudioMinuteUsd},
            ${billingBasis},
            ${cost.amountUsd}
        )
        RETURNING id::text AS id
    `;

    return {
        id: row.id,
        amountUsd: cost.amountUsd,
        billingBasis: cost.billingBasis,
        pricePerMillionInputUsd: cost.pricePerMillionInputUsd,
        pricePerMillionOutputUsd: cost.pricePerMillionOutputUsd,
        pricePerMillionCachedInputUsd: cost.pricePerMillionCachedInputUsd,
        pricePerAudioMinuteUsd: cost.pricePerAudioMinuteUsd,
        missingPrice: cost.missingPrice,
    };
}
