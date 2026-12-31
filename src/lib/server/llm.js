import { createMistral } from "@ai-sdk/mistral";
import { createOpenAI } from "@ai-sdk/openai";
import { APICallError, generateText, InvalidResponseDataError, NoObjectGeneratedError, Output } from "ai";

import { recordCostEntry } from "#lib/server/costs.js";
import { NonRetryableJobError } from "#lib/server/jobs/errors.js";
import { getModelPrice } from "#lib/server/model-prices.js";

const PROVIDER_DEFAULTS = {
    openrouter: {
        model: "tencent/hy4-flash",
        base_url: "https://openrouter.ai/api/v1",
    },
    mistral: {
        model: "mistral-5-nano",
        base_url: "https://api.mistral.ai",
    },
};
const DEFAULT_PROVIDER = "openrouter";
const DEFAULT_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_CENTS = 100;
// The reasoning of a model counts in the length of its answer, so the answer needs more room.
const REASONING_TOKENS = 6000;
const COST_BASIS = "list_price";
// One call, then three other tries after 3, 6 and 9 seconds.
const RETRY_WAITS_MS = [3000, 6000, 9000];
const MODEL_DEFAULTS = {
    "tencent/hy4-flash": { reasoning_effort: "none", temperature: 0 },
    "tencent/hy4.1-flash": { reasoning_effort: "none", temperature: 0 },
    "mistral-5-nano": { reasoning_effort: "low" },
};
const REASONING_EFFORTS_BY_MODEL = {
    "mistral-5-nano": ["low", "high", "max"],
};
const KNOWN_REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

function readEnvironment(env, name, fallback = "") {
    const value = env[name];

    if (typeof value !== "string" || value.trim() === "") return fallback;

    return value.trim();
}

function readDurationMs(env, name, fallbackMs) {
    const value = readEnvironment(env, name);

    if (value === "") return fallbackMs;

    const seconds = Number(value);

    if (!Number.isFinite(seconds) || seconds <= 0) {
        throw new Error(`${name} must be a positive number of seconds`);
    }

    return Math.round(seconds * 1000);
}

function normalizeBaseUrl(value) {
    return value.replace(/\/+$/, "");
}

function modelDefaults(provider, model) {
    if (MODEL_DEFAULTS[model]) return MODEL_DEFAULTS[model];
    if (provider === "mistral") return { reasoning_effort: "low" };

    return { reasoning_effort: "none", temperature: 0 };
}

function reasoningEffortsForModel(model) {
    return REASONING_EFFORTS_BY_MODEL[model] ?? KNOWN_REASONING_EFFORTS;
}

function mistralBaseUrl(baseUrl) {
    if (baseUrl.endsWith("/v1")) return baseUrl;

    return `${baseUrl}/v1`;
}

function parseJsonContent(content) {
    try {
        return JSON.parse(
            String(content ?? "")
                .trim()
                .replace(/^```(?:json)?\s*|\s*```$/gu, ""),
        );
    } catch {
        return null;
    }
}

function convertMessagePart(part) {
    if (!part || typeof part !== "object") {
        throw new Error("Message part must be an object");
    }

    if (part.type === "text") {
        return { type: "text", text: part.text };
    }

    if (part.type === "image_url") {
        const url = typeof part.image_url === "string" ? part.image_url : part.image_url?.url;
        const match = /^data:([^;,]+);base64,(.*)$/su.exec(url ?? "");

        if (!match) {
            throw new Error("Image message part must contain a base64 data URL");
        }

        return { type: "file", mediaType: match[1], data: match[2] };
    }

    throw new Error(`Unsupported message part type: ${part.type}`);
}

function convertMessages(messages) {
    if (!Array.isArray(messages) || messages.length === 0) {
        throw new Error("messages must be a non-empty array");
    }

    return messages.map((message) => {
        if (message.role === "system") {
            return { role: "system", content: message.content };
        }

        if (message.role === "user") {
            return {
                role: "user",
                content:
                    typeof message.content === "string"
                        ? message.content
                        : message.content.map((part) => convertMessagePart(part)),
            };
        }

        if (message.role === "assistant") {
            return {
                role: "assistant",
                content:
                    typeof message.content === "string"
                        ? [{ type: "text", text: message.content }]
                        : message.content.map((part) => convertMessagePart(part)),
            };
        }

        throw new Error(`Unsupported message role: ${message.role}`);
    });
}

function readTokenCount(value) {
    return Number.isInteger(value) && value >= 0 ? value : 0;
}

function normalizeUsage(usage) {
    const input = Number.isInteger(usage?.inputTokens) ? usage.inputTokens : 0;
    const cached = readTokenCount(usage?.inputTokenDetails?.cacheReadTokens);
    const output = readTokenCount(usage?.outputTokens);

    return {
        input_tokens: Math.max(input - cached, 0),
        output_tokens: output,
        cached_input_tokens: cached,
    };
}

function isKnownPrice(price) {
    return (
        Number.isFinite(price?.price_per_million_input_usd) &&
        price.price_per_million_input_usd >= 0 &&
        Number.isFinite(price?.price_per_million_output_usd) &&
        price.price_per_million_output_usd >= 0 &&
        Number.isFinite(price?.price_per_million_cached_input_usd) &&
        price.price_per_million_cached_input_usd >= 0
    );
}

function isTimeoutError(error) {
    for (let current = error; current; current = current.cause) {
        if (current.name === "TimeoutError") return true;
    }

    return false;
}

function isTransientError(error, timeoutSignal) {
    if (APICallError.isInstance(error)) {
        if (error.statusCode === undefined || error.statusCode === null) return true;
        if (error.statusCode === 429 || error.statusCode >= 500) return true;
        if (error.statusCode >= 200 && error.statusCode < 300) return true;

        return false;
    }

    if (InvalidResponseDataError.isInstance(error)) return true;

    return timeoutSignal?.aborted === true || isTimeoutError(error);
}

function wait(ms, signal) {
    if (ms <= 0) return Promise.resolve();

    return new Promise((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer);
            reject(signal.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);

        if (signal?.aborted) onAbort();
        else signal?.addEventListener("abort", onAbort, { once: true });
    });
}

function createModel(config, fetchImpl) {
    if (config.provider === "openrouter") {
        const openrouter = createOpenAI({
            apiKey: config.api_key,
            baseURL: config.base_url,
            fetch: fetchImpl,
        });

        return openrouter.chat(config.model);
    }

    if (config.provider === "mistral") {
        const mistral = createMistral({
            apiKey: config.api_key,
            baseURL: mistralBaseUrl(config.base_url),
            fetch: fetchImpl,
        });

        return mistral.chat(config.model);
    }

    throw new Error(`Unsupported LLM provider: ${config.provider}`);
}

export function resolveLlmConfig(env = process.env) {
    const provider = readEnvironment(
        env,
        "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER",
        DEFAULT_PROVIDER,
    ).toLowerCase();
    const providerDefaults = PROVIDER_DEFAULTS[provider];

    if (!providerDefaults) {
        throw new Error(`Unsupported LLM provider: ${provider}`);
    }

    const model = readEnvironment(env, "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_MODEL", providerDefaults.model);
    const defaults = modelDefaults(provider, model);
    const reasoningEffort = readEnvironment(
        env,
        "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_REASONING_EFFORT",
        defaults.reasoning_effort,
    ).toLowerCase();
    const supportedEfforts = reasoningEffortsForModel(model);

    if (!supportedEfforts.includes(reasoningEffort)) {
        throw new Error(
            `Unsupported reasoning effort for ${model}: ${reasoningEffort} (supported: ${supportedEfforts.join(", ")})`,
        );
    }

    const baseUrl = normalizeBaseUrl(
        readEnvironment(env, "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL", providerDefaults.base_url),
    );

    if (baseUrl === "") {
        throw new Error("SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL must not be empty");
    }

    return {
        provider,
        model,
        reasoning_effort: reasoningEffort,
        ...(defaults.temperature === undefined ? {} : { temperature: defaults.temperature }),
        base_url: baseUrl,
        api_key: readEnvironment(env, "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY"),
        timeout_ms: readDurationMs(env, "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_TIMEOUT_SECONDS", DEFAULT_TIMEOUT_MS),
    };
}

export function isLlmConfigured(env = process.env) {
    return readEnvironment(env, "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY") !== "";
}

export function getLlmInfo(env = process.env) {
    const config = resolveLlmConfig(env);

    if (config.api_key === "") {
        throw new Error("SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY is not configured");
    }

    return {
        provider: config.provider,
        model: config.model,
        reasoning_effort: config.reasoning_effort,
        base_url: config.base_url,
    };
}

class LlmClient {
    #config;
    #model;
    #priceKnown;
    #attribution;
    #signal;
    #maxCents;
    #spentCents = 0;
    #recordCost;
    #retryWaits;

    constructor({ config, model, price, attribution, signal, maxCents, recordCost, retryWaits }) {
        this.#config = config;
        this.#model = model;
        this.#priceKnown = isKnownPrice(price);
        this.#attribution = attribution;
        this.#signal = signal;
        this.#maxCents = maxCents;
        this.#recordCost = recordCost;
        this.#retryWaits = retryWaits;
        this.model = config.model;
        this.provider = config.provider;
        this.reasoning_effort = config.reasoning_effort;
    }

    #assertPriceKnown() {
        if (this.#priceKnown) return;

        throw new NonRetryableJobError(
            `The price of model ${this.model} is unknown in model_prices; the call is refused because the budget cannot be checked`,
        );
    }

    checkBudget() {
        this.#signal?.throwIfAborted();
        this.#assertPriceKnown();

        if (this.#spentCents >= this.#maxCents) {
            throw new NonRetryableJobError(
                `Budget reached: ${this.#spentCents.toFixed(2)} cents of ${this.#maxCents} cents. Run again to continue.`,
            );
        }
    }

    #generateOptions({ messages, maxTokens, isJson, attemptSignal }) {
        return {
            model: this.#model,
            messages,
            allowSystemInMessages: true,
            maxOutputTokens: maxTokens + (this.#config.reasoning_effort === "none" ? 0 : REASONING_TOKENS),
            maxRetries: 0,
            abortSignal: attemptSignal,
            reasoning: this.#config.reasoning_effort,
            ...(this.#config.temperature === undefined ? {} : { temperature: this.#config.temperature }),
            ...(isJson ? { output: Output.json() } : {}),
        };
    }

    async #callModel({ messages, maxTokens, isJson, attemptSignal }) {
        try {
            const result = await generateText(this.#generateOptions({ messages, maxTokens, isJson, attemptSignal }));

            return {
                content: result.text,
                finishReason: result.finishReason,
                usage: result.usage,
            };
        } catch (error) {
            if (NoObjectGeneratedError.isInstance(error)) {
                return {
                    content: error.text ?? "",
                    finishReason: error.finishReason ?? null,
                    usage: error.usage,
                };
            }

            throw error;
        }
    }

    async #recordUsage(rawUsage) {
        const usage = normalizeUsage(rawUsage);
        const recorded = await this.#recordCost({
            userId: this.#attribution.userId ?? null,
            importId: this.#attribution.importId ?? null,
            stageId: this.#attribution.stageId ?? null,
            origin: this.#attribution.origin ?? "import",
            operation: this.#attribution.operation ?? "llm",
            provider: this.#config.provider,
            model: this.#config.model,
            inputTokens: usage.input_tokens,
            outputTokens: usage.output_tokens,
            cachedInputTokens: usage.cached_input_tokens,
            billingBasis: COST_BASIS,
        });
        const cost = recorded?.amountUsd ?? null;

        if (typeof cost !== "number" || !Number.isFinite(cost)) {
            throw new NonRetryableJobError(
                `The price of model ${this.model} is unknown; the call cost could not be computed`,
            );
        }

        this.#spentCents += cost * 100;

        return { cost, usage };
    }

    async chat({ messages, maxTokens, isJson = false }) {
        this.#signal?.throwIfAborted();
        this.#assertPriceKnown();

        const convertedMessages = convertMessages(messages);
        const startedAt = performance.now();
        let answer;
        let lastError;

        for (let attempt = 0; attempt <= this.#retryWaits.length; attempt += 1) {
            this.#signal?.throwIfAborted();

            const timeoutSignal = AbortSignal.timeout(this.#config.timeout_ms);
            const attemptSignal = this.#signal ? AbortSignal.any([this.#signal, timeoutSignal]) : timeoutSignal;

            try {
                answer = await this.#callModel({
                    messages: convertedMessages,
                    maxTokens,
                    isJson,
                    attemptSignal,
                });
                break;
            } catch (error) {
                if (this.#signal?.aborted) this.#signal.throwIfAborted();

                lastError = error;

                // A wrong key or a refused model gives the same error at each try.
                if (!isTransientError(error, timeoutSignal)) {
                    throw new NonRetryableJobError(`The model refuses the call: ${error.message}`, { cause: error });
                }

                if (attempt === this.#retryWaits.length) break;

                await wait(this.#retryWaits[attempt], this.#signal);
            }
        }

        if (!answer) {
            const message = lastError instanceof Error ? lastError.message : String(lastError);

            throw new Error(`The model does not answer: ${message}`, { cause: lastError });
        }

        const { cost, usage } = await this.#recordUsage(answer.usage);

        return {
            content: answer.content,
            finishReason: answer.finishReason,
            usage,
            cost,
            seconds: (performance.now() - startedAt) / 1000,
        };
    }

    async askJson({ system, user, maxTokens }) {
        const answer = await this.chat({
            messages: [
                { role: "system", content: system },
                { role: "user", content: JSON.stringify(user) },
            ],
            maxTokens,
            isJson: true,
        });

        return { ...answer, data: parseJsonContent(answer.content) };
    }
}

export async function createLlmClient({
    config = resolveLlmConfig(),
    attribution = {},
    signal,
    maxCents = DEFAULT_MAX_CENTS,
    getPrice = getModelPrice,
    recordCost = recordCostEntry,
    fetchImpl = globalThis.fetch,
    retryWaits = RETRY_WAITS_MS,
} = {}) {
    if (config.api_key === "") {
        throw new Error("SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY is not configured");
    }

    const price = await getPrice({
        provider: config.provider,
        model: config.model,
        billingBasis: COST_BASIS,
    });

    return new LlmClient({
        config,
        model: createModel(config, fetchImpl),
        price,
        attribution,
        signal,
        maxCents,
        recordCost,
        retryWaits,
    });
}
