import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";

const MODELS_DEV_URL = "https://models.dev/api.json";
const LITELLM_URL = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const FETCH_TIMEOUT_MS = 30_000;
const PRICE_DECIMALS = 8;
const AUDIO_PRICE_DECIMALS = 7;

function roundPrice(value) {
    return Math.round(value * 10 ** PRICE_DECIMALS) / 10 ** PRICE_DECIMALS;
}

function pricePerMillion(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? roundPrice(value) : null;
}

function pricePerMillionFromTokenPrice(value) {
    return pricePerMillion(typeof value === "number" ? value * 1_000_000 : null);
}

// LiteLLM rounds the price of one second, so 0.0035 USD per minute becomes 0.0034999980.
// Seven decimals give the published price back.
function pricePerMinuteFromSecondPrice(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0
        ? Number((value * 60).toFixed(AUDIO_PRICE_DECIMALS))
        : null;
}

function normalizeProvider(value) {
    if (typeof value !== "string") return null;

    const provider = value.trim().toLowerCase();

    return provider.length > 0 ? provider : null;
}

function normalizeModel(value) {
    if (typeof value !== "string") return null;

    const model = value.trim();

    return model.length > 0 ? model : null;
}

function buildPriceRow({ provider, model, billingBasis, input, output, cached, audioMinute = null, source }) {
    if (!provider || !model) return null;
    if (input === null && output === null && cached === null && audioMinute === null) return null;

    return {
        provider,
        model,
        billing_basis: billingBasis,
        price_per_million_input_usd: input,
        price_per_million_output_usd: output,
        price_per_million_cached_input_usd: cached,
        price_per_audio_minute_usd: audioMinute,
        source,
    };
}

export function normalizeModelsDev(data) {
    if (!data || typeof data !== "object") return [];

    return Object.entries(data).flatMap(([providerKey, provider]) => {
        const providerId = normalizeProvider(providerKey);
        const models =
            provider && typeof provider === "object" && provider.models && typeof provider.models === "object"
                ? provider.models
                : {};

        if (!providerId) return [];

        return Object.entries(models)
            .map(([modelKey, model]) => {
                const cost = model && typeof model === "object" ? (model.cost ?? {}) : {};
                const modelId = normalizeModel(model?.id) ?? normalizeModel(modelKey);

                return buildPriceRow({
                    provider: providerId,
                    model: modelId,
                    billingBasis: "list_price",
                    input: pricePerMillion(cost.input),
                    output: pricePerMillion(cost.output),
                    cached: pricePerMillion(cost.cache_read),
                    source: "models.dev",
                });
            })
            .filter((row) => row !== null);
    });
}

export function normalizeLiteLlm(data) {
    if (!data || typeof data !== "object") return [];

    return Object.entries(data).flatMap(([key, entry]) => {
        if (!entry || typeof entry !== "object") return [];

        const separator = key.indexOf("/");
        const keyPrefix = separator === -1 ? null : key.slice(0, separator);
        const keyModel = separator === -1 ? key : key.slice(separator + 1);
        const provider = normalizeProvider(entry.litellm_provider) ?? normalizeProvider(keyPrefix);
        const model = normalizeModel(keyModel);

        if (!provider || !model) return [];

        return [
            buildPriceRow({
                provider,
                model,
                billingBasis: "list_price",
                input: pricePerMillionFromTokenPrice(entry.input_cost_per_token),
                output: pricePerMillionFromTokenPrice(entry.output_cost_per_token),
                cached: pricePerMillionFromTokenPrice(entry.cache_read_input_token_cost),
                // Other modes use a price per second for video or for server time.
                audioMinute:
                    entry.mode === "audio_transcription"
                        ? pricePerMinuteFromSecondPrice(entry.input_cost_per_second)
                        : null,
                source: "litellm",
            }),
            buildPriceRow({
                provider,
                model,
                billingBasis: "batch",
                input: pricePerMillionFromTokenPrice(entry.input_cost_per_token_batches),
                output: pricePerMillionFromTokenPrice(entry.output_cost_per_token_batches),
                cached: pricePerMillionFromTokenPrice(entry.cache_read_input_token_cost_batches),
                source: "litellm",
            }),
        ].filter((row) => row !== null);
    });
}

// models.dev wins over LiteLLM when both publish a price for the same model
// and billing basis. Manual rows live only in the database and are protected
// by the upsert statement. models.dev has no price per minute of audio, so the
// LiteLLM audio price stays.
export function mergePriceRows(modelsDevRows, litellmRows) {
    const keyOf = (row) => `${row.provider}\u0000${row.model}\u0000${row.billing_basis}`;
    const litellmByKey = new Map(litellmRows.map((row) => [keyOf(row), row]));
    const modelsDevByKey = new Map(
        modelsDevRows.map((row) => [
            keyOf(row),
            {
                ...row,
                price_per_audio_minute_usd: litellmByKey.get(keyOf(row))?.price_per_audio_minute_usd ?? null,
            },
        ]),
    );

    return [...new Map([...litellmByKey, ...modelsDevByKey]).values()];
}

export async function upsertModelPrices(rows, { db = sql } = {}) {
    if (rows.length === 0) return { attempted: 0, upserted: 0, skipped_manual: 0 };

    const saved = await db.unsafe(
        `INSERT INTO model_prices (
            provider,
            model,
            billing_basis,
            price_per_million_input_usd,
            price_per_million_output_usd,
            price_per_million_cached_input_usd,
            price_per_audio_minute_usd,
            source,
            fetched_at,
            updated_at
        )
        SELECT
            row.provider,
            row.model,
            row.billing_basis,
            row.price_per_million_input_usd,
            row.price_per_million_output_usd,
            row.price_per_million_cached_input_usd,
            row.price_per_audio_minute_usd,
            row.source,
            now(),
            now()
        FROM jsonb_to_recordset($1::jsonb) AS row(
            provider text,
            model text,
            billing_basis text,
            price_per_million_input_usd numeric,
            price_per_million_output_usd numeric,
            price_per_million_cached_input_usd numeric,
            price_per_audio_minute_usd numeric,
            source text
        )
        ON CONFLICT (provider, model, billing_basis) DO UPDATE SET
            price_per_million_input_usd = EXCLUDED.price_per_million_input_usd,
            price_per_million_output_usd = EXCLUDED.price_per_million_output_usd,
            price_per_million_cached_input_usd = EXCLUDED.price_per_million_cached_input_usd,
            price_per_audio_minute_usd = EXCLUDED.price_per_audio_minute_usd,
            source = EXCLUDED.source,
            fetched_at = now(),
            updated_at = now()
        WHERE model_prices.source <> 'manual'
        RETURNING 1`,
        [db.json(rows)],
    );

    return {
        attempted: rows.length,
        upserted: saved.length,
        skipped_manual: rows.length - saved.length,
    };
}

async function saveModelPrices(rows) {
    return await sql.begin((tx) => upsertModelPrices(rows, { db: tx }));
}

async function fetchJson(url, { fetchImpl = fetch, signal } = {}) {
    const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
    const response = await fetchImpl(url, {
        headers: { accept: "application/json" },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${url}`);
    }

    return await response.json();
}

export async function refreshModelPrices({ fetchImpl = fetch, save = saveModelPrices, signal } = {}) {
    const [modelsDevResult, litellmResult] = await Promise.allSettled([
        fetchJson(MODELS_DEV_URL, { fetchImpl, signal }).then((data) => normalizeModelsDev(data)),
        fetchJson(LITELLM_URL, { fetchImpl, signal }).then((data) => normalizeLiteLlm(data)),
    ]);

    if (modelsDevResult.status === "rejected") {
        logger.warn({ err: modelsDevResult.reason }, "Could not fetch models.dev prices");
    }

    if (litellmResult.status === "rejected") {
        logger.warn({ err: litellmResult.reason }, "Could not fetch LiteLLM prices");
    }

    if (modelsDevResult.status === "rejected" && litellmResult.status === "rejected") {
        throw new Error("Could not fetch any model price source");
    }

    const modelsDevRows = modelsDevResult.status === "fulfilled" ? modelsDevResult.value : [];
    const litellmRows = litellmResult.status === "fulfilled" ? litellmResult.value : [];
    const rows = mergePriceRows(modelsDevRows, litellmRows);
    const saved = await save(rows);

    return {
        sources: {
            models_dev: modelsDevResult.status === "fulfilled" ? modelsDevRows.length : null,
            litellm: litellmResult.status === "fulfilled" ? litellmRows.length : null,
        },
        merged: rows.length,
        upserted: saved.upserted,
        skipped_manual: saved.skipped_manual,
    };
}

function numericOrNull(value) {
    return value === null || value === undefined ? null : Number(value);
}

export async function getModelPrice({ provider, model, billingBasis = "list_price" }, { db = sql } = {}) {
    const [row] = await db`
        SELECT
            price_per_million_input_usd,
            price_per_million_output_usd,
            price_per_million_cached_input_usd,
            price_per_audio_minute_usd
        FROM model_prices
        WHERE provider = ${provider}
          AND model = ${model}
          AND billing_basis = ${billingBasis}
    `;

    if (!row) return null;

    return {
        provider,
        model,
        billing_basis: billingBasis,
        price_per_million_input_usd: numericOrNull(row.price_per_million_input_usd),
        price_per_million_output_usd: numericOrNull(row.price_per_million_output_usd),
        price_per_million_cached_input_usd: numericOrNull(row.price_per_million_cached_input_usd),
        price_per_audio_minute_usd: numericOrNull(row.price_per_audio_minute_usd),
    };
}
