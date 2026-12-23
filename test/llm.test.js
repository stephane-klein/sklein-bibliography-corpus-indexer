import assert from "node:assert/strict";
import test from "node:test";

import {
    buildChatBody,
    buildLlmCacheKey,
    downloadBatchOutput,
    extractMessageText,
    getLlmInfo,
    parseBatchOutput,
    parseChatCompletionResponse,
    recordLlmCost,
    resolveLlmConfig,
    sendChatCompletion,
    submitBatchJob,
    waitForBatchJob,
} from "../src/lib/server/llm.js";

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: { "content-type": "application/json" },
    });
}

function mistralCompletion(content, usage = {}) {
    return {
        model: "mistral-5-nano",
        choices: [
            {
                finish_reason: "stop",
                message: { role: "assistant", content },
            },
        ],
        usage: {
            prompt_tokens: 20,
            completion_tokens: 14,
            prompt_tokens_details: { cached_tokens: 5 },
            completion_tokens_details: { reasoning_tokens: 10 },
            ...usage,
        },
    };
}

const CONFIG = resolveLlmConfig({
    SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY: "test-key",
    SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL: "https://mistral.example.test/",
});

test("resolves LLM defaults and validates reasoning effort", () => {
    const config = resolveLlmConfig({});

    assert.equal(config.provider, "mistral");
    assert.equal(config.model, "mistral-5-nano");
    assert.equal(config.reasoning_effort, "high");
    assert.equal(config.base_url, "https://api.mistral.ai");
    assert.equal(config.batch_poll_interval_ms, 5000);
    assert.equal(config.batch_timeout_ms, 3_600_000);
    assert.equal(config.api_key, "");

    for (const effort of ["low", "high", "max"]) {
        assert.equal(
            resolveLlmConfig({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_REASONING_EFFORT: effort }).reasoning_effort,
            effort,
        );
    }

    assert.throws(
        () => resolveLlmConfig({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_REASONING_EFFORT: "medium" }),
        /Unsupported reasoning effort for mistral-5-nano/,
    );
    assert.throws(
        () => resolveLlmConfig({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER: "openai" }),
        /Unsupported LLM provider/,
    );
    assert.throws(
        () => resolveLlmConfig({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BATCH_TIMEOUT_SECONDS: "0" }),
        /positive number of seconds/,
    );
    assert.equal(CONFIG.base_url, "https://mistral.example.test");
    assert.equal(CONFIG.api_key, "test-key");
});

test("requires the API key for getLlmInfo", () => {
    assert.throws(() => getLlmInfo({}), /LLM_API_KEY is not configured/);
    assert.deepEqual(getLlmInfo({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY: "secret" }), {
        provider: "mistral",
        model: "mistral-5-nano",
        reasoning_effort: "high",
        base_url: "https://api.mistral.ai",
    });
});

test("builds a chat body with reasoning effort and strict schema", () => {
    const schema = { type: "object" };
    const body = buildChatBody({
        config: CONFIG,
        messages: [{ role: "user", content: "hello" }],
        responseFormat: { type: "json_schema", json_schema: { name: "toc_review", strict: true, schema } },
        maxTokens: 4096,
    });

    assert.deepEqual(body, {
        model: "mistral-5-nano",
        messages: [{ role: "user", content: "hello" }],
        response_format: { type: "json_schema", json_schema: { name: "toc_review", strict: true, schema } },
        max_tokens: 4096,
        reasoning_effort: "high",
    });
    assert.equal(
        buildChatBody({
            config: CONFIG,
            messages: [{ role: "user", content: "hello" }],
            responseFormat: { type: "json_schema" },
            maxTokens: 16,
            temperature: 1,
        }).temperature,
        1,
    );
});

test("extracts only text chunks from a reasoning response", () => {
    assert.equal(extractMessageText("plain"), "plain");
    assert.equal(
        extractMessageText([
            {
                type: "thinking",
                thinking: [{ type: "text", text: "internal reasoning" }],
            },
            { type: "text", text: '{"entries":' },
            { type: "text", text: "[]}" },
        ]),
        '{"entries":[]}',
    );
    assert.throws(() => extractMessageText(42), /neither a string nor a list/);
    assert.throws(() => extractMessageText([{ type: "text" }]), /no text/);
});

test("parses a Mistral chat completion with usage and cached tokens", () => {
    const parsed = parseChatCompletionResponse(
        mistralCompletion([
            { type: "thinking", thinking: [] },
            { type: "text", text: "OK" },
        ]),
    );

    assert.equal(parsed.text, "OK");
    assert.equal(parsed.finish_reason, "stop");
    assert.equal(parsed.model, "mistral-5-nano");
    assert.deepEqual(parsed.usage, {
        input_tokens: 20,
        output_tokens: 14,
        cached_input_tokens: 5,
    });
    assert.throws(() => parseChatCompletionResponse({}), /no choices/);
    assert.throws(
        () => parseChatCompletionResponse(mistralCompletion("OK", { prompt_tokens: -1 })),
        /non-negative integer/,
    );
});

test("sends a chat completion request to Mistral", async () => {
    let captured;

    const result = await sendChatCompletion({
        config: CONFIG,
        body: { model: "mistral-5-nano", messages: [{ role: "user", content: "hi" }] },
        fetchImpl: async (url, options) => {
            captured = { url, options };
            return jsonResponse(mistralCompletion('{"ok":true}'));
        },
    });

    assert.equal(captured.url, "https://mistral.example.test/v1/chat/completions");
    assert.equal(captured.options.method, "POST");
    assert.equal(captured.options.headers.Authorization, "Bearer test-key");
    assert.equal(JSON.parse(captured.options.body).model, "mistral-5-nano");
    assert.equal(result.text, '{"ok":true}');
    assert.equal(result.usage.input_tokens, 20);
    assert.equal(result.usage.cached_input_tokens, 5);

    await assert.rejects(
        () =>
            sendChatCompletion({
                config: CONFIG,
                body: {},
                fetchImpl: async () =>
                    new Response(JSON.stringify({ message: "reasoning_effort is not supported" }), {
                        status: 422,
                        headers: { "content-type": "application/json" },
                    }),
            }),
        /Mistral API error 422.*reasoning_effort is not supported/,
    );
});

test("submits and polls a Mistral batch job", async () => {
    const requests = [];

    const job = await submitBatchJob({
        config: CONFIG,
        body: {
            model: "mistral-5-nano",
            messages: [{ role: "user", content: "hi" }],
            response_format: { type: "json_schema", json_schema: { name: "toc_review", strict: true } },
            max_tokens: 4096,
            temperature: 0,
            reasoning_effort: "high",
        },
        fetchImpl: async (url, options) => {
            requests.push({ url, options });

            if (options.method === "POST") return jsonResponse({ id: "batch-1", status: "QUEUED" });

            if (url.endsWith("/batch-1"))
                return jsonResponse({ id: "batch-1", status: "SUCCESS", output_file: "file-1" });

            throw new Error(`Unexpected request: ${options.method} ${url}`);
        },
    });

    assert.equal(job.id, "batch-1");
    const submitted = JSON.parse(requests[0].options.body);
    assert.equal(submitted.model, "mistral-5-nano");
    assert.equal(submitted.endpoint, "/v1/chat/completions");
    assert.equal(submitted.requests[0].custom_id, "toc_review");
    assert.equal(submitted.requests[0].body.model, undefined);
    assert.equal(submitted.requests[0].body.reasoning_effort, "high");

    const finished = await waitForBatchJob({
        config: CONFIG,
        jobId: "batch-1",
        fetchImpl: async (url) => {
            requests.push({ url, options: { method: "GET" } });
            return jsonResponse({ id: "batch-1", status: "SUCCESS", output_file: "file-1" });
        },
        sleepImpl: async () => {},
    });

    assert.equal(finished.status, "SUCCESS");

    const output = await downloadBatchOutput({
        config: CONFIG,
        fileId: "file-1",
        fetchImpl: async (url, options) => {
            requests.push({ url, options });
            return new Response(
                `${JSON.stringify({
                    custom_id: "toc_review",
                    response: { status_code: 200, body: mistralCompletion('{"entries":[]}') },
                    error: null,
                })}\n`,
                { status: 200, headers: { "content-type": "text/plain" } },
            );
        },
    });
    const parsed = parseBatchOutput({ text: output });

    assert.equal(parsed.text, '{"entries":[]}');
    assert.equal(parsed.usage.output_tokens, 14);
    assert.equal(requests.at(-1).url, "https://mistral.example.test/v1/files/file-1/content");
});

test("fails a batch job on an error status or timeout", async () => {
    await assert.rejects(
        () =>
            waitForBatchJob({
                config: CONFIG,
                jobId: "batch-2",
                fetchImpl: async () =>
                    jsonResponse({ id: "batch-2", status: "FAILED", errors: [{ message: "bad input" }] }),
                sleepImpl: async () => {},
            }),
        /FAILED: bad input/,
    );

    let calls = 0;

    await assert.rejects(
        () =>
            waitForBatchJob({
                config: CONFIG,
                jobId: "batch-3",
                fetchImpl: async () => jsonResponse({ id: "batch-3", status: "RUNNING" }),
                sleepImpl: async () => {},
                now: () => {
                    calls += 1;
                    return calls * 1000;
                },
                timeoutMs: 500,
            }),
        /did not finish before the timeout/,
    );

    assert.throws(
        () =>
            parseBatchOutput({
                text: JSON.stringify({ custom_id: "toc_review", error: { message: "rejected" }, response: null }),
            }),
        /failed: /,
    );
});

test("records LLM cost with provider tokens and billing basis", async () => {
    let recorded;

    const result = await recordLlmCost({
        config: CONFIG,
        usage: { input_tokens: 20, output_tokens: 14, cached_input_tokens: 5 },
        billingBasis: "batch",
        attribution: {
            userId: "user-1",
            importId: "42",
            stageId: "7",
            origin: "import",
            operation: "toc_review",
        },
        recordCost: async (entry) => {
            recorded = entry;

            return {
                amountUsd: 0.001,
                billingBasis: entry.billingBasis,
                pricePerMillionInputUsd: 0.0525,
                pricePerMillionOutputUsd: 0.15,
                pricePerMillionCachedInputUsd: 0.00625,
            };
        },
    });

    assert.deepEqual(recorded, {
        userId: "user-1",
        importId: "42",
        stageId: "7",
        origin: "import",
        operation: "toc_review",
        provider: "mistral",
        model: "mistral-5-nano",
        inputTokens: 20,
        outputTokens: 14,
        cachedInputTokens: 5,
        billingBasis: "batch",
    });
    assert.deepEqual(result, {
        cost_usd: 0.001,
        cost_basis: "batch",
        price_per_million_input_usd: 0.0525,
        price_per_million_output_usd: 0.15,
        price_per_million_cached_input_usd: 0.00625,
    });
});

test("builds stable LLM cache keys that change with reasoning effort", () => {
    const body = { model: "mistral-5-nano", reasoning_effort: "high", messages: [] };
    const first = buildLlmCacheKey({
        provider: "mistral",
        model: "mistral-5-nano",
        promptVersion: "toc-review-v1",
        request: body,
    });
    const same = buildLlmCacheKey({
        provider: "mistral",
        model: "mistral-5-nano",
        promptVersion: "toc-review-v1",
        request: { messages: [], reasoning_effort: "high", model: "mistral-5-nano" },
    });
    const different = buildLlmCacheKey({
        provider: "mistral",
        model: "mistral-5-nano",
        promptVersion: "toc-review-v1",
        request: { ...body, reasoning_effort: "low" },
    });

    assert.equal(first.path, same.path);
    assert.notEqual(first.path, different.path);
    assert.match(first.path, /^cache\/llm\/mistral-mistral-5-nano\/toc-review-v1\/[0-9a-f]{64}\.json$/);
    assert.match(first.requestHash, /^sha256:[0-9a-f]{64}$/);
});

test("ignores selected fields in a cache key while keeping legacy keys computable", () => {
    const options = {
        provider: "mistral",
        model: "mistral-5-nano",
        promptVersion: "markdown-clean-v1",
    };
    const request = { model: "mistral-5-nano", messages: [{ role: "user", content: "hi" }], max_tokens: 8192 };
    const legacy = buildLlmCacheKey({ ...options, request });
    const semantic = buildLlmCacheKey({ ...options, request, ignoredFields: ["max_tokens"] });
    const larger = buildLlmCacheKey({
        ...options,
        request: { ...request, max_tokens: 16384 },
        ignoredFields: ["max_tokens"],
    });

    assert.equal(semantic.path, larger.path);
    assert.notEqual(semantic.path, legacy.path);
    assert.equal(buildLlmCacheKey({ ...options, request: { ...request, max_tokens: 8192 } }).path, legacy.path);
});
