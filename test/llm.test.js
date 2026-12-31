import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import { planCost } from "../src/lib/server/costs.js";
import { NonRetryableJobError } from "../src/lib/server/jobs/errors.js";
import { createLlmClient, getLlmInfo, resolveLlmConfig } from "../src/lib/server/llm.js";

const PRICE = {
    price_per_million_input_usd: 1,
    price_per_million_output_usd: 2,
    price_per_million_cached_input_usd: 0.1,
};
const API_KEY_ENV = "SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY";

function openAiResponse(content, usage = {}) {
    return {
        id: "chat-1",
        object: "chat.completion",
        created: 1,
        model: "tencent/hy4-flash",
        choices: [
            {
                index: 0,
                finish_reason: "stop",
                message: { role: "assistant", content },
            },
        ],
        usage: {
            prompt_tokens: 1000,
            completion_tokens: 200,
            total_tokens: 1200,
            prompt_tokens_details: { cached_tokens: 0 },
            ...usage,
        },
    };
}

function mistralResponse(content, usage = {}) {
    return {
        id: "chat-1",
        object: "chat.completion",
        created: 1,
        model: "mistral-5-nano",
        choices: [
            {
                index: 0,
                finish_reason: "stop",
                message: {
                    role: "assistant",
                    content: Array.isArray(content) ? content : [{ type: "text", text: content }],
                },
            },
        ],
        usage: {
            prompt_tokens: 20,
            completion_tokens: 14,
            total_tokens: 34,
            prompt_token_details: { cached_tokens: 0 },
            ...usage,
        },
    };
}

async function startServer(handler) {
    const requests = [];
    const server = createServer(async (request, response) => {
        const chunks = [];

        for await (const chunk of request) chunks.push(chunk);

        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));

        requests.push({ url: request.url, method: request.method, headers: request.headers, body });
        const reply = await handler({ request: requests.at(-1), count: requests.length });
        const status = reply.status ?? 200;
        const responseBody = reply.body ?? reply;

        if (response.destroyed) return;
        response.statusCode = status;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(responseBody));
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

    return {
        url: `http://127.0.0.1:${server.address().port}`,
        requests,
        close: () =>
            new Promise((resolve, reject) => {
                server.closeAllConnections?.();
                server.close((error) => (error ? reject(error) : resolve()));
            }),
    };
}

function openRouterEnv(server, extra = {}) {
    return {
        SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER: "openrouter",
        SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL: `${server.url}/v1`,
        [API_KEY_ENV]: "test-key",
        ...extra,
    };
}

function mistralEnv(server, extra = {}) {
    return {
        SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER: "mistral",
        SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL: server.url,
        [API_KEY_ENV]: "test-key",
        ...extra,
    };
}

async function createClient(env, { recordCalls = [], retryWaits = [0, 0, 0], ...options } = {}) {
    return await createLlmClient({
        config: resolveLlmConfig(env),
        attribution: {
            userId: "user-1",
            importId: "42",
            stageId: "7",
            origin: "import",
            operation: "test_operation",
        },
        getPrice: async () => PRICE,
        recordCost: async (entry) => {
            recordCalls.push(entry);
            const cost = planCost({
                inputTokens: entry.inputTokens,
                outputTokens: entry.outputTokens,
                cachedInputTokens: entry.cachedInputTokens,
                price: PRICE,
                billingBasis: entry.billingBasis,
            });

            return { amountUsd: cost.amountUsd, billingBasis: cost.billingBasis };
        },
        retryWaits,
        ...options,
    });
}

test("resolves LLM defaults, models and reasoning efforts", () => {
    const config = resolveLlmConfig({});

    assert.equal(config.provider, "openrouter");
    assert.equal(config.model, "tencent/hy4-flash");
    assert.equal(config.reasoning_effort, "none");
    assert.equal(config.temperature, 0);
    assert.equal(config.base_url, "https://openrouter.ai/api/v1");
    assert.equal(config.timeout_ms, 300_000);
    assert.equal(config.api_key, "");

    const mistral = resolveLlmConfig({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER: "mistral" });

    assert.equal(mistral.model, "mistral-5-nano");
    assert.equal(mistral.reasoning_effort, "low");
    assert.equal(mistral.base_url, "https://api.mistral.ai");
    assert.equal("temperature" in mistral, false);

    assert.equal(
        resolveLlmConfig({
            SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER: "mistral",
            SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_REASONING_EFFORT: "high",
        }).reasoning_effort,
        "high",
    );
    assert.equal(
        resolveLlmConfig({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_MODEL: "tencent/hy4.1-flash" }).reasoning_effort,
        "none",
    );
    assert.equal(
        resolveLlmConfig({
            SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_MODEL: "tencent/hy4.1-flash",
            SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_REASONING_EFFORT: "high",
        }).reasoning_effort,
        "high",
    );
    assert.equal(
        resolveLlmConfig({
            SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER: "mistral",
            SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL: "https://mistral.example.test/v1/",
        }).base_url,
        "https://mistral.example.test/v1",
    );
    assert.throws(
        () =>
            resolveLlmConfig({
                SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER: "mistral",
                SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_REASONING_EFFORT: "medium",
            }),
        /Unsupported reasoning effort for mistral-5-nano/,
    );
    assert.throws(
        () => resolveLlmConfig({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER: "openai" }),
        /Unsupported LLM provider/,
    );
    assert.throws(
        () => resolveLlmConfig({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_TIMEOUT_SECONDS: "0" }),
        /positive number of seconds/,
    );
});

test("requires the API key for getLlmInfo", () => {
    assert.throws(() => getLlmInfo({}), /LLM_API_KEY is not configured/);
    assert.deepEqual(getLlmInfo({ [API_KEY_ENV]: "secret" }), {
        provider: "openrouter",
        model: "tencent/hy4-flash",
        reasoning_effort: "none",
        base_url: "https://openrouter.ai/api/v1",
    });
});

test("sends system messages, images and settings to OpenRouter", async () => {
    const server = await startServer(() => openAiResponse("hello"));

    try {
        const recordCalls = [];
        const client = await createClient(openRouterEnv(server), { recordCalls });

        const answer = await client.chat({
            messages: [
                { role: "system", content: "You read a page." },
                {
                    role: "user",
                    content: [
                        { type: "text", text: "Read this page." },
                        { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
                    ],
                },
            ],
            maxTokens: 1234,
        });

        assert.equal(server.requests.length, 1);
        const request = server.requests[0];

        assert.equal(request.url, "/v1/chat/completions");
        assert.equal(request.headers.authorization, "Bearer test-key");
        assert.equal(request.body.model, "tencent/hy4-flash");
        assert.equal(request.body.temperature, 0);
        assert.equal(request.body.reasoning_effort, "none");
        assert.equal(request.body.max_tokens, 1234);
        assert.deepEqual(request.body.messages, [
            { role: "system", content: "You read a page." },
            {
                role: "user",
                content: [
                    { type: "text", text: "Read this page." },
                    { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
                ],
            },
        ]);
        assert.equal(answer.content, "hello");
        assert.equal(answer.finishReason, "stop");
        assert.equal(answer.usage.input_tokens, 1000);
        assert.equal(answer.usage.output_tokens, 200);
        assert.equal(answer.usage.cached_input_tokens, 0);
        assert.equal(answer.cost, 0.0014);
        assert.ok(answer.seconds >= 0);
        assert.deepEqual(recordCalls[0], {
            userId: "user-1",
            importId: "42",
            stageId: "7",
            origin: "import",
            operation: "test_operation",
            provider: "openrouter",
            model: "tencent/hy4-flash",
            inputTokens: 1000,
            outputTokens: 200,
            cachedInputTokens: 0,
            billingBasis: "list_price",
        });
    } finally {
        await server.close();
    }
});

test("sends a Mistral request with reasoning, no temperature and image parts", async () => {
    const server = await startServer(() =>
        mistralResponse([
            { type: "thinking", thinking: [{ type: "text", text: "thinking" }] },
            { type: "text", text: "bon" },
            { type: "text", text: "jour" },
        ]),
    );

    try {
        const recordCalls = [];
        const client = await createClient(mistralEnv(server), { recordCalls });
        const answer = await client.chat({
            messages: [
                { role: "system", content: "You read a page." },
                {
                    role: "user",
                    content: [
                        { type: "text", text: "Read this page." },
                        { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
                    ],
                },
            ],
            maxTokens: 6000,
        });

        assert.equal(server.requests.length, 1);
        const request = server.requests[0];

        assert.equal(request.url, "/v1/chat/completions");
        assert.equal(request.body.model, "mistral-5-nano");
        assert.equal(request.body.reasoning_effort, "low");
        // The reasoning gets 6000 tokens more than the answer.
        assert.equal(request.body.max_tokens, 12000);
        assert.equal("temperature" in request.body, false);
        assert.equal(request.body.messages[0].role, "system");
        assert.equal(request.body.messages[0].content, "You read a page.");
        assert.equal(request.body.messages[1].content[0].text, "Read this page.");
        assert.equal(request.body.messages[1].content[1].type, "image_url");
        assert.equal(request.body.messages[1].content[1].image_url, "data:image/png;base64,AAAA");
        assert.equal(answer.content, "bonjour");
        assert.equal(answer.finishReason, "stop");
        assert.equal(recordCalls.length, 1);
    } finally {
        await server.close();
    }
});

test("accepts a Mistral base URL with or without /v1", async () => {
    const server = await startServer(() => mistralResponse("ok"));

    try {
        for (const baseUrl of [server.url, `${server.url}/v1`]) {
            const client = await createClient({
                ...mistralEnv(server),
                SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL: baseUrl,
            });

            await client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 });
        }

        assert.deepEqual(
            server.requests.map((request) => request.url),
            ["/v1/chat/completions", "/v1/chat/completions"],
        );
    } finally {
        await server.close();
    }
});

test("sends JSON mode and parses fenced or invalid JSON", async () => {
    const server = await startServer(({ count }) => {
        if (count === 1) {
            return openAiResponse('```json\n{"roles":{"c1":"quote"}}\n```');
        }

        if (count === 2) {
            return openAiResponse("not json");
        }

        return openAiResponse('{"ok":true}');
    });

    try {
        const recordCalls = [];
        const client = await createClient(openRouterEnv(server), { recordCalls });

        const fenced = await client.askJson({ system: "system", user: { blocks: ["c1"] }, maxTokens: 4000 });

        assert.deepEqual(server.requests[0].body.response_format, { type: "json_object" });
        assert.equal(server.requests[0].body.messages[0].content, "system");
        assert.deepEqual(JSON.parse(server.requests[0].body.messages[1].content), { blocks: ["c1"] });
        assert.deepEqual(fenced.data, { roles: { c1: "quote" } });

        const invalid = await client.askJson({ system: "system", user: {}, maxTokens: 4000 });

        assert.equal(invalid.data, null);
        assert.equal(invalid.content, "not json");
        assert.equal(recordCalls.length, 2);
        assert.equal(invalid.cost, 0.0014);

        const valid = await client.askJson({ system: "system", user: {}, maxTokens: 4000 });

        assert.deepEqual(valid.data, { ok: true });
    } finally {
        await server.close();
    }
});

test("uses Mistral JSON mode", async () => {
    const server = await startServer(() => mistralResponse('{"roles":{"c1":"normal"}}'));

    try {
        const client = await createClient(mistralEnv(server));
        const answer = await client.askJson({ system: "system", user: { blocks: [] }, maxTokens: 4000 });

        assert.deepEqual(server.requests[0].body.response_format, { type: "json_object" });
        assert.deepEqual(answer.data, { roles: { c1: "normal" } });
    } finally {
        await server.close();
    }
});

test("retries after a request timeout", async () => {
    const server = await startServer(({ count }) =>
        count === 1
            ? new Promise((resolve) => setTimeout(() => resolve(openAiResponse("late")), 150))
            : openAiResponse("ok"),
    );

    try {
        const client = await createClient(
            openRouterEnv(server, { SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_TIMEOUT_SECONDS: "0.05" }),
        );
        const answer = await client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 });

        assert.equal(answer.content, "ok");
        assert.equal(server.requests.length, 2);
    } finally {
        await server.close();
    }
});

test("retries a network error", async () => {
    const server = await startServer(() => openAiResponse("ok"));
    let calls = 0;
    const fetchImpl = async (url, options) => {
        calls += 1;
        if (calls === 1) {
            throw Object.assign(new TypeError("fetch failed"), {
                cause: Object.assign(new Error("socket"), { code: "ECONNRESET" }),
            });
        }

        return await fetch(url, options);
    };

    try {
        const client = await createClient(openRouterEnv(server), { fetchImpl });
        const answer = await client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 });

        assert.equal(answer.content, "ok");
        assert.equal(calls, 2);
        assert.equal(server.requests.length, 1);
    } finally {
        await server.close();
    }
});

test("retries transient errors three times and stops on a client error", async () => {
    const server = await startServer(({ count }) => {
        if (count <= 2) return { status: count === 1 ? 500 : 429, body: { error: { message: "busy" } } };

        return openAiResponse("ok");
    });

    try {
        const client = await createClient(openRouterEnv(server));
        const answer = await client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 });

        assert.equal(answer.content, "ok");
        assert.equal(server.requests.length, 3);
    } finally {
        await server.close();
    }

    const failing = await startServer(() => ({ status: 500, body: { error: { message: "down" } } }));

    try {
        const client = await createClient(openRouterEnv(failing));

        await assert.rejects(
            client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 }),
            /The model does not answer: .*down/,
        );
        assert.equal(failing.requests.length, 4);
    } finally {
        await failing.close();
    }

    const refused = await startServer(() => ({ status: 401, body: { error: { message: "bad key" } } }));

    try {
        const client = await createClient(openRouterEnv(refused));

        await assert.rejects(
            client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 }),
            (error) => error instanceof NonRetryableJobError && /refuses the call: .*bad key/.test(error.message),
        );
        assert.equal(refused.requests.length, 1);
    } finally {
        await refused.close();
    }
});

test("retries an OpenRouter answer without choices", async () => {
    const server = await startServer(({ count }) =>
        count === 1 ? { error: { message: "host error" } } : openAiResponse("ok"),
    );

    try {
        const client = await createClient(openRouterEnv(server));
        const answer = await client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 });

        assert.equal(answer.content, "ok");
        assert.equal(server.requests.length, 2);
    } finally {
        await server.close();
    }

    const empty = await startServer(() => ({ error: { message: "host error" } }));

    try {
        const client = await createClient(openRouterEnv(empty));

        await assert.rejects(
            client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 }),
            /The model does not answer/,
        );
        assert.equal(empty.requests.length, 4);
    } finally {
        await empty.close();
    }
});

test("cancels a call through its signal", async () => {
    const server = await startServer(
        () => new Promise((resolve) => setTimeout(() => resolve(openAiResponse("late")), 100)),
    );

    try {
        const controller = new AbortController();
        const client = await createClient(openRouterEnv(server), { signal: controller.signal });

        controller.abort();

        assert.throws(() => client.checkBudget(), { name: "AbortError" });
        await assert.rejects(client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 }), {
            name: "AbortError",
        });
        assert.equal(server.requests.length, 0);

        const running = new AbortController();
        const pending = createClient(openRouterEnv(server), { signal: running.signal });

        const promise = pending.then((active) =>
            active.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 }),
        );

        setTimeout(() => running.abort(), 10);

        await assert.rejects(promise, { name: "AbortError" });
        assert.equal(server.requests.length, 1);
    } finally {
        await server.close();
    }
});

test("stops when the budget is reached and refuses an unknown price", async () => {
    const server = await startServer(() => openAiResponse("ok", { prompt_tokens: 1000, completion_tokens: 1000 }));

    try {
        const client = await createClient(openRouterEnv(server), { maxCents: 0.05 });

        await client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 });

        assert.throws(
            () => client.checkBudget(),
            (error) => error instanceof NonRetryableJobError && /Budget reached/.test(error.message),
        );
        await client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 });
        assert.equal(server.requests.length, 2);

        const unknown = await createLlmClient({
            config: resolveLlmConfig(openRouterEnv(server)),
            getPrice: async () => null,
            recordCost: async () => {
                throw new Error("cost must not be recorded");
            },
        });
        const before = server.requests.length;

        assert.throws(
            () => unknown.checkBudget(),
            (error) =>
                error instanceof NonRetryableJobError &&
                /price of model tencent\/hy4-flash is unknown/.test(error.message),
        );
        await assert.rejects(
            unknown.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 }),
            NonRetryableJobError,
        );
        assert.equal(server.requests.length, before);
    } finally {
        await server.close();
    }
});

test("counts cached input tokens once in the call cost", async () => {
    const server = await startServer(() =>
        openAiResponse("ok", {
            prompt_tokens: 1000,
            completion_tokens: 200,
            prompt_tokens_details: { cached_tokens: 300 },
        }),
    );

    try {
        const recordCalls = [];
        const client = await createClient(openRouterEnv(server), { recordCalls });
        const answer = await client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 });

        assert.equal(answer.usage.input_tokens, 700);
        assert.equal(answer.usage.cached_input_tokens, 300);
        assert.equal(answer.usage.output_tokens, 200);
        assert.equal(answer.cost, 0.00113);
        assert.equal(recordCalls.length, 1);
        assert.equal(recordCalls[0].inputTokens, 700);
        assert.equal(recordCalls[0].cachedInputTokens, 300);
        assert.equal(recordCalls[0].outputTokens, 200);
    } finally {
        await server.close();
    }
});

test("converts Mistral cached usage", async () => {
    const server = await startServer(() =>
        mistralResponse("ok", {
            prompt_tokens: 20,
            completion_tokens: 14,
            total_tokens: 34,
            prompt_token_details: { cached_tokens: 5 },
        }),
    );

    try {
        const client = await createClient(mistralEnv(server));
        const answer = await client.chat({ messages: [{ role: "user", content: "hello" }], maxTokens: 100 });

        assert.equal(answer.usage.input_tokens, 15);
        assert.equal(answer.usage.cached_input_tokens, 5);
        assert.equal(answer.usage.output_tokens, 14);
    } finally {
        await server.close();
    }
});
