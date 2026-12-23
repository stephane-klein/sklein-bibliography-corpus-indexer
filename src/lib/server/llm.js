import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { recordCostEntry } from "#lib/server/costs.js";
import { stableStringify } from "#lib/server/imports/cache.js";

export const DEFAULT_REASONING_EFFORT = "high";
export const MISTRAL_BATCH_CUSTOM_ID = "toc_review";
export const MISTRAL_BATCH_ENDPOINT = "/v1/chat/completions";

const SUPPORTED_PROVIDERS = new Set(["mistral"]);
const DEFAULT_PROVIDER = "mistral";
const DEFAULT_MODEL = "mistral-5-nano";
const DEFAULT_BASE_URL = "https://api.mistral.ai";
const DEFAULT_TIMEOUT_MS = 300_000;
const DEFAULT_BATCH_POLL_INTERVAL_MS = 5_000;
const DEFAULT_BATCH_TIMEOUT_MS = 3_600_000;
const REASONING_EFFORTS_BY_MODEL = {
    "mistral-5-nano": ["low", "high", "max"],
};
const KNOWN_REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const PENDING_BATCH_STATUSES = new Set(["QUEUED", "RUNNING", "PENDING"]);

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

function reasoningEffortsForModel(model) {
    return REASONING_EFFORTS_BY_MODEL[model] ?? KNOWN_REASONING_EFFORTS;
}

function sanitizePathSegment(value) {
    const cleaned = value
        .trim()
        .replace(/[^A-Za-z0-9._-]+/g, "_")
        .replace(/^\.+/, "_");

    return cleaned === "" ? "unknown" : cleaned;
}

function isTokenCount(value) {
    return Number.isInteger(value) && value >= 0;
}

function readTokenCount(value, label) {
    if (value === undefined || value === null) return 0;

    const tokens = Number(value);

    if (!isTokenCount(tokens)) {
        throw new Error(`${label} must be a non-negative integer`);
    }

    return tokens;
}

export function resolveLlmConfig(env = process.env) {
    const provider = readEnvironment(
        env,
        "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER",
        DEFAULT_PROVIDER,
    ).toLowerCase();

    if (!SUPPORTED_PROVIDERS.has(provider)) {
        throw new Error(`Unsupported LLM provider: ${provider}`);
    }

    const model = readEnvironment(env, "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_MODEL", DEFAULT_MODEL);
    const reasoningEffort = readEnvironment(
        env,
        "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_REASONING_EFFORT",
        DEFAULT_REASONING_EFFORT,
    ).toLowerCase();
    const supportedEfforts = reasoningEffortsForModel(model);

    if (!supportedEfforts.includes(reasoningEffort)) {
        throw new Error(
            `Unsupported reasoning effort for ${model}: ${reasoningEffort} (supported: ${supportedEfforts.join(", ")})`,
        );
    }

    const baseUrl = normalizeBaseUrl(
        readEnvironment(env, "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL", DEFAULT_BASE_URL),
    );

    if (baseUrl === "") {
        throw new Error("SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL must not be empty");
    }

    return {
        provider,
        model,
        reasoning_effort: reasoningEffort,
        base_url: baseUrl,
        api_key: readEnvironment(env, "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY"),
        timeout_ms: readDurationMs(env, "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_TIMEOUT_SECONDS", DEFAULT_TIMEOUT_MS),
        batch_poll_interval_ms: readDurationMs(
            env,
            "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BATCH_POLL_INTERVAL_SECONDS",
            DEFAULT_BATCH_POLL_INTERVAL_MS,
        ),
        batch_timeout_ms: readDurationMs(
            env,
            "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BATCH_TIMEOUT_SECONDS",
            DEFAULT_BATCH_TIMEOUT_MS,
        ),
    };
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

export function buildChatBody({ config, messages, responseFormat, maxTokens, temperature }) {
    if (!Array.isArray(messages) || messages.length === 0) {
        throw new Error("messages must be a non-empty array");
    }

    if (!Number.isInteger(maxTokens) || maxTokens <= 0) {
        throw new Error("maxTokens must be a positive integer");
    }

    return {
        model: config.model,
        messages,
        response_format: responseFormat,
        max_tokens: maxTokens,
        reasoning_effort: config.reasoning_effort,
        ...(temperature === undefined ? {} : { temperature }),
    };
}

export function extractMessageText(content) {
    if (typeof content === "string") return content;

    if (!Array.isArray(content)) {
        throw new Error("Message content is neither a string nor a list of chunks");
    }

    return content
        .filter((chunk) => chunk && chunk.type === "text")
        .map((chunk) => {
            if (typeof chunk.text !== "string") {
                throw new Error("Text chunk has no text");
            }

            return chunk.text;
        })
        .join("");
}

export function parseChatCompletionResponse(payload) {
    const choice = payload?.choices?.[0];

    if (!choice) {
        throw new Error("Chat completion response has no choices");
    }

    const usage = payload?.usage ?? {};
    const details = usage.prompt_tokens_details ?? {};

    return {
        text: extractMessageText(choice.message?.content),
        finish_reason: choice.finish_reason ?? null,
        model: payload?.model ?? null,
        usage: {
            input_tokens: readTokenCount(usage.prompt_tokens, "prompt_tokens"),
            output_tokens: readTokenCount(usage.completion_tokens, "completion_tokens"),
            cached_input_tokens: readTokenCount(details.cached_tokens, "prompt_tokens_details.cached_tokens"),
        },
    };
}

export function buildLlmCacheKey({ provider, model, promptVersion, request, ignoredFields = [] }) {
    const normalizedRequest =
        ignoredFields.length === 0
            ? request
            : Object.fromEntries(Object.entries(request).filter(([key]) => !ignoredFields.includes(key)));
    const hash = createHash("sha256").update(stableStringify(normalizedRequest)).digest("hex");

    return {
        requestHash: `sha256:${hash}`,
        path: `cache/llm/${sanitizePathSegment(provider)}-${sanitizePathSegment(model)}/${sanitizePathSegment(promptVersion)}/${hash}.json`,
    };
}

function combineSignals(signal, timeoutMs) {
    const timeout = AbortSignal.timeout(timeoutMs);

    return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function readResponseDetail(response) {
    try {
        const text = await response.text();

        return text.slice(0, 1000);
    } catch {
        return "";
    }
}

async function requestMistral({ config, path, method = "GET", body, expectJson = true, fetchImpl = fetch, signal }) {
    if (config.api_key === "") {
        throw new Error("SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY is not configured");
    }

    const headers = {
        Authorization: `Bearer ${config.api_key}`,
        Accept: expectJson ? "application/json" : "text/plain",
    };

    if (body !== undefined) headers["Content-Type"] = "application/json";

    const response = await fetchImpl(`${config.base_url}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: combineSignals(signal, config.timeout_ms),
    });

    if (!response.ok) {
        const detail = await readResponseDetail(response);

        throw new Error(`Mistral API error ${response.status} on ${method} ${path}: ${detail}`);
    }

    if (!expectJson) return await response.text();

    try {
        return await response.json();
    } catch (error) {
        throw new Error(`Mistral API returned invalid JSON on ${method} ${path}: ${error.message}`, {
            cause: error,
        });
    }
}

export async function sendChatCompletion({ config, body, fetchImpl = fetch, signal }) {
    const payload = await requestMistral({
        config,
        path: "/v1/chat/completions",
        method: "POST",
        body,
        fetchImpl,
        signal,
    });

    return parseChatCompletionResponse(payload);
}

export function batchRequestBody(body) {
    return Object.fromEntries(Object.entries(body).filter(([key]) => key !== "model"));
}

export async function submitBatchJob({ config, body, fetchImpl = fetch, signal }) {
    const job = await requestMistral({
        config,
        path: "/v1/batch/jobs",
        method: "POST",
        body: {
            model: config.model,
            endpoint: MISTRAL_BATCH_ENDPOINT,
            requests: [{ custom_id: MISTRAL_BATCH_CUSTOM_ID, body: batchRequestBody(body) }],
        },
        fetchImpl,
        signal,
    });

    if (!job || typeof job.id !== "string" || job.id === "") {
        throw new Error("Mistral batch job response has no id");
    }

    return job;
}

export async function getBatchJob({ config, jobId, fetchImpl = fetch, signal }) {
    return await requestMistral({
        config,
        path: `/v1/batch/jobs/${encodeURIComponent(jobId)}`,
        fetchImpl,
        signal,
    });
}

export async function waitForBatchJob({
    config,
    jobId,
    fetchImpl = fetch,
    signal,
    checkpoint = async () => {},
    sleepImpl = sleep,
    now = () => Date.now(),
    pollIntervalMs = config.batch_poll_interval_ms,
    timeoutMs = config.batch_timeout_ms,
}) {
    const deadline = now() + timeoutMs;

    while (true) {
        await checkpoint();

        const job = await getBatchJob({ config, jobId, fetchImpl, signal });

        if (job.status === "SUCCESS") return job;

        if (!PENDING_BATCH_STATUSES.has(job.status)) {
            const details =
                Array.isArray(job.errors) && job.errors.length > 0
                    ? `: ${job.errors.map((error) => error?.message ?? String(error)).join("; ")}`
                    : "";

            throw new Error(`Mistral batch job ${jobId} ended with status ${job.status}${details}`);
        }

        if (now() >= deadline) {
            throw new Error(`Mistral batch job ${jobId} did not finish before the timeout (status: ${job.status})`);
        }

        await sleepImpl(pollIntervalMs, undefined, signal ? { signal } : undefined);
    }
}

export async function downloadBatchOutput({ config, fileId, fetchImpl = fetch, signal }) {
    if (typeof fileId !== "string" || fileId === "") {
        throw new Error("Mistral batch job has no output_file");
    }

    return await requestMistral({
        config,
        path: `/v1/files/${encodeURIComponent(fileId)}/content`,
        expectJson: false,
        fetchImpl,
        signal,
    });
}

export function parseBatchOutput({ text, customId = MISTRAL_BATCH_CUSTOM_ID }) {
    const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== "");
    const records = lines.map((line) => {
        try {
            return JSON.parse(line);
        } catch (error) {
            throw new Error(`Mistral batch output line is not JSON: ${error.message}`, { cause: error });
        }
    });
    const record = records.find((entry) => entry.custom_id === customId);

    if (!record) {
        throw new Error(`Mistral batch output has no result for ${customId}`);
    }

    if (record.error) {
        throw new Error(`Mistral batch request ${customId} failed: ${JSON.stringify(record.error)}`);
    }

    const response = record.response ?? {};
    const statusCode = response.status_code;

    if (statusCode !== 200) {
        throw new Error(
            `Mistral batch request ${customId} failed with status ${statusCode}: ${JSON.stringify(response.body).slice(0, 1000)}`,
        );
    }

    const payload =
        typeof response.body === "string"
            ? (() => {
                  try {
                      return JSON.parse(response.body);
                  } catch (error) {
                      throw new Error(`Mistral batch response body is not JSON: ${error.message}`, {
                          cause: error,
                      });
                  }
              })()
            : response.body;

    return parseChatCompletionResponse(payload);
}

export async function recordLlmCost({
    config,
    usage,
    billingBasis = "list_price",
    attribution,
    recordCost = recordCostEntry,
}) {
    const cost = await recordCost({
        userId: attribution?.userId ?? null,
        importId: attribution?.importId ?? null,
        stageId: attribution?.stageId ?? null,
        origin: attribution?.origin ?? "import",
        operation: attribution?.operation ?? "llm",
        provider: config.provider,
        model: config.model,
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
        cachedInputTokens: usage.cached_input_tokens,
        billingBasis,
    });

    return {
        cost_usd: cost.amountUsd,
        cost_basis: cost.billingBasis,
        price_per_million_input_usd: cost.pricePerMillionInputUsd,
        price_per_million_output_usd: cost.pricePerMillionOutputUsd,
        price_per_million_cached_input_usd: cost.pricePerMillionCachedInputUsd,
    };
}
