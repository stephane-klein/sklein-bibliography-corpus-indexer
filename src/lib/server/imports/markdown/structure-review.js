import { buildChatBody, buildLlmCacheKey, recordLlmCost, sendChatCompletion } from "#lib/server/llm.js";

import { importObjectExists, readImportObjectText, writeImportObjectText } from "../cache.js";
import { parseLlmCacheEntry } from "../llm-cache.js";
import {
    MARKDOWN_STRUCTURE_OPERATION,
    MARKDOWN_STRUCTURE_PROMPT_VERSION,
    buildMarkdownStructurePrompt,
    chunkStructureCandidates,
    parseMarkdownStructureJson,
    validateMarkdownStructureOutput,
} from "./structure-llm.js";

const JSON_CONTENT_TYPE = "application/json; charset=utf-8";
const COST_BASIS = "list_price";

const defaultCache = {
    exists: (path) => importObjectExists(path),
    readText: (path) => readImportObjectText(path),
    writeText: (path, text) => writeImportObjectText(path, text, { contentType: JSON_CONTENT_TYPE }),
};

const accumulateUsage = (summary, usage = {}) => {
    const input = usage.input_tokens ?? 0;
    const output = usage.output_tokens ?? 0;
    const cached = usage.cached_input_tokens ?? 0;

    summary.input_tokens += input;
    summary.output_tokens += output;
    summary.cached_input_tokens += cached;
    summary.tokens += input + output + cached;
};

const baseInfo = (llmConfig, candidates, batches) => ({
    provider: llmConfig.provider,
    model: llmConfig.model,
    reasoning_effort: llmConfig.reasoning_effort,
    prompt_version: MARKDOWN_STRUCTURE_PROMPT_VERSION,
    candidates: candidates.length,
    batches,
    llm_cache_hits: 0,
});

export async function resolveStructureCandidates({
    candidates,
    bookTitle = "",
    llmConfig,
    attribution = {},
    signal,
    checkpoint = async () => {},
    maxCandidatesPerRequest = undefined,
    completion = sendChatCompletion,
    recordCost = recordLlmCost,
    cache = defaultCache,
}) {
    const batches = chunkStructureCandidates(candidates, maxCandidatesPerRequest);

    if (batches.length === 0) {
        return {
            status: "skipped",
            reason: "no_candidates",
            roles: new Map(),
            info: { ...baseInfo(llmConfig ?? { provider: null, model: null, reasoning_effort: null }, [], 0) },
        };
    }

    if (!llmConfig || llmConfig.api_key === "") {
        return {
            status: "skipped",
            reason: "missing_api_key",
            roles: new Map(),
            info: baseInfo(
                llmConfig ?? { provider: null, model: null, reasoning_effort: null },
                candidates,
                batches.length,
            ),
        };
    }

    const roles = new Map();
    const summary = {
        ...baseInfo(llmConfig, candidates, batches.length),
        input_tokens: 0,
        output_tokens: 0,
        cached_input_tokens: 0,
        tokens: 0,
        cost_usd: 0,
        cost_basis: COST_BASIS,
        cost_priced: true,
    };

    for (const [batchIndex, batch] of batches.entries()) {
        await checkpoint();

        const prompt = buildMarkdownStructurePrompt({ bookTitle, candidates: batch });
        const body = buildChatBody({
            config: llmConfig,
            messages: prompt.messages,
            responseFormat: prompt.responseFormat,
            maxTokens: prompt.maxTokens,
        });
        const cacheKey = buildLlmCacheKey({
            provider: llmConfig.provider,
            model: llmConfig.model,
            promptVersion: MARKDOWN_STRUCTURE_PROMPT_VERSION,
            request: body,
        });

        if (await cache.exists(cacheKey.path)) {
            const entry = parseLlmCacheEntry(await cache.readText(cacheKey.path), {
                config: llmConfig,
                requestHash: cacheKey.requestHash,
            });
            const cachedRoles = validateMarkdownStructureOutput(entry.content, batch);

            for (const [id, role] of cachedRoles) roles.set(id, role);

            summary.llm_cache_hits += 1;
            accumulateUsage(summary, entry.usage);
            continue;
        }

        const response = await completion({ config: llmConfig, body, signal });

        if (response.finish_reason === "length") {
            throw new Error("Markdown structure response is truncated");
        }

        const parsed = parseMarkdownStructureJson(response.text);
        const batchRoles = validateMarkdownStructureOutput(parsed, batch);
        const cost = await recordCost({
            config: llmConfig,
            usage: response.usage,
            billingBasis: COST_BASIS,
            attribution: {
                userId: attribution.userId ?? null,
                origin: "import",
                operation: MARKDOWN_STRUCTURE_OPERATION,
                importId: attribution.importId,
                stageId: attribution.stageId,
            },
        });

        for (const [id, role] of batchRoles) roles.set(id, role);

        accumulateUsage(summary, response.usage);
        if (cost?.cost_usd === null || cost?.cost_usd === undefined) {
            summary.cost_priced = false;
        } else {
            summary.cost_usd = Math.round((summary.cost_usd + cost.cost_usd) * 1e8) / 1e8;
        }
        if (cost?.cost_basis) summary.cost_basis = cost.cost_basis;

        const entryUsage = {
            input_tokens: response.usage?.input_tokens ?? 0,
            output_tokens: response.usage?.output_tokens ?? 0,
            cached_input_tokens: response.usage?.cached_input_tokens ?? 0,
            tokens:
                (response.usage?.input_tokens ?? 0) +
                (response.usage?.output_tokens ?? 0) +
                (response.usage?.cached_input_tokens ?? 0),
            cost_usd: cost?.cost_usd ?? null,
            cost_basis: cost?.cost_basis ?? COST_BASIS,
            price_per_million_input_usd: cost?.price_per_million_input_usd ?? null,
            price_per_million_output_usd: cost?.price_per_million_output_usd ?? null,
            price_per_million_cached_input_usd: cost?.price_per_million_cached_input_usd ?? null,
        };

        await cache.writeText(
            cacheKey.path,
            JSON.stringify({
                provider: llmConfig.provider,
                model: llmConfig.model,
                reasoning_effort: llmConfig.reasoning_effort,
                prompt_version: MARKDOWN_STRUCTURE_PROMPT_VERSION,
                request_hash: cacheKey.requestHash,
                billing_basis: COST_BASIS,
                finish_reason: response.finish_reason,
                content: parsed,
                usage: entryUsage,
                batch: batchIndex + 1,
            }),
        );
        await checkpoint();
    }

    return {
        status: "resolved",
        roles,
        info: summary,
    };
}
