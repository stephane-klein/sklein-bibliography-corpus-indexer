import assert from "node:assert/strict";
import test from "node:test";

import { resolveLlmConfig } from "../../src/lib/server/llm.js";
import {
    MARKDOWN_STRUCTURE_OPERATION,
    MARKDOWN_STRUCTURE_PROMPT_VERSION,
    MARKDOWN_STRUCTURE_SCHEMA_NAME,
    buildMarkdownStructurePrompt,
    chunkStructureCandidates,
    parseMarkdownStructureJson,
    validateMarkdownStructureOutput,
} from "../../src/lib/server/imports/markdown/structure-llm.js";
import { resolveStructureCandidates } from "../../src/lib/server/imports/markdown/structure-review.js";

const LLM_CONFIG = resolveLlmConfig({
    SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY: "test-key",
    SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL: "https://mistral.example.test",
});

const CANDIDATES = [
    {
        id: "c1",
        kind: "quote",
        tag: "div",
        classes: ["box-a"],
        text: "Une citation.",
        style: { margin_left_em: 1, margin_right_em: 1, font_size_ratio: 1, text_align: "left" },
        context_before: "Le texte.",
        context_after: "",
        section_title: "Chapitre",
        href: "chapter.xhtml#section",
    },
    {
        id: "c2",
        kind: "heading",
        tag: "p",
        classes: ["big"],
        text: "Un titre.",
        style: { margin_left_em: 0, margin_right_em: 0, font_size_ratio: 1.1, text_align: "left" },
        context_before: "",
        context_after: "Le texte.",
        section_title: "Chapitre",
        href: "chapter.xhtml#section",
    },
];

function createCache() {
    const objects = new Map();

    return {
        objects,
        cache: {
            exists: async (path) => objects.has(path),
            readText: async (path) => objects.get(path),
            writeText: async (path, text) => {
                objects.set(path, text);
            },
        },
    };
}

test("builds a strict prompt with all candidates and the expected roles", () => {
    const prompt = buildMarkdownStructurePrompt({ bookTitle: "  Un   livre ", candidates: CANDIDATES });
    const user = JSON.parse(prompt.messages[1].content);

    assert.equal(prompt.messages[0].role, "system");
    assert.equal(user.book_title, "Un livre");
    assert.deepEqual(user.candidates, CANDIDATES);
    assert.equal(prompt.responseFormat.type, "json_schema");
    assert.equal(prompt.responseFormat.json_schema.name, MARKDOWN_STRUCTURE_SCHEMA_NAME);
    assert.equal(prompt.responseFormat.json_schema.strict, true);
    assert.ok(prompt.responseFormat.json_schema.schema.properties.blocks.items.properties.role.enum.includes("quote"));
    assert.ok(
        prompt.responseFormat.json_schema.schema.properties.blocks.items.properties.role.enum.includes("heading_1"),
    );
    assert.ok(prompt.responseFormat.json_schema.schema.properties.blocks.items.properties.role.enum.includes("normal"));
    assert.ok(prompt.maxTokens >= 512);
});

test("parses and validates the response against the candidate ids", () => {
    const parsed = parseMarkdownStructureJson(
        '```json\n{"blocks":[{"id":"c1","role":"quote"},{"id":"c2","role":"normal"}]}\n```',
    );
    const roles = validateMarkdownStructureOutput(parsed, CANDIDATES);

    assert.equal(roles.get("c1"), "quote");
    assert.equal(roles.get("c2"), "normal");
    assert.throws(
        () => validateMarkdownStructureOutput({ blocks: [{ id: "c1", role: "quote" }] }, CANDIDATES),
        /returned 1 blocks, expected 2/,
    );
    assert.throws(
        () =>
            validateMarkdownStructureOutput(
                {
                    blocks: [
                        { id: "c1", role: "quote" },
                        { id: "missing", role: "normal" },
                    ],
                },
                CANDIDATES,
            ),
        /unknown candidate id/,
    );
    assert.throws(
        () =>
            validateMarkdownStructureOutput(
                {
                    blocks: [
                        { id: "c1", role: "quote" },
                        { id: "c1", role: "normal" },
                    ],
                },
                CANDIDATES,
            ),
        /duplicate candidate id/,
    );
    assert.throws(
        () =>
            validateMarkdownStructureOutput(
                {
                    blocks: [
                        { id: "c1", role: "sideways" },
                        { id: "c2", role: "normal" },
                    ],
                },
                CANDIDATES,
            ),
        /invalid role/,
    );
});

test("splits many candidates into bounded request batches", () => {
    const candidates = Array.from({ length: 5 }, (_, index) => ({ id: `c${index + 1}` }));

    assert.deepEqual(
        chunkStructureCandidates(candidates, 2).map((batch) => batch.map((candidate) => candidate.id)),
        [["c1", "c2"], ["c3", "c4"], ["c5"]],
    );
    assert.deepEqual(chunkStructureCandidates([], 2), []);
});

test("returns skipped when no API key is configured or there are no candidates", async () => {
    const skippedNoCandidates = await resolveStructureCandidates({
        candidates: [],
        llmConfig: LLM_CONFIG,
        completion: async () => {
            throw new Error("completion must not run");
        },
    });

    assert.equal(skippedNoCandidates.status, "skipped");
    assert.equal(skippedNoCandidates.reason, "no_candidates");
    assert.equal(skippedNoCandidates.roles.size, 0);

    const skippedNoKey = await resolveStructureCandidates({
        candidates: CANDIDATES,
        llmConfig: { ...LLM_CONFIG, api_key: "" },
        completion: async () => {
            throw new Error("completion must not run");
        },
    });

    assert.equal(skippedNoKey.status, "skipped");
    assert.equal(skippedNoKey.reason, "missing_api_key");
    assert.equal(skippedNoKey.roles.size, 0);
});

test("resolves candidates once, records cost and reuses the LLM cache", async () => {
    const { cache, objects } = createCache();
    const requests = [];
    const costs = [];
    const completion = async ({ body }) => {
        requests.push(body);
        const payload = JSON.parse(body.messages[1].content);

        return {
            text: JSON.stringify({
                blocks: payload.candidates.map((candidate, index) => ({
                    id: candidate.id,
                    role: index === 0 ? "quote" : "normal",
                })),
            }),
            finish_reason: "stop",
            usage: { input_tokens: 12, output_tokens: 4, cached_input_tokens: 0 },
        };
    };
    const recordCost = async (input) => {
        costs.push(input);

        return {
            cost_usd: 0.01,
            cost_basis: "list_price",
            price_per_million_input_usd: 1,
            price_per_million_output_usd: 2,
            price_per_million_cached_input_usd: 0.1,
        };
    };
    const result = await resolveStructureCandidates({
        candidates: CANDIDATES,
        bookTitle: "Un livre",
        llmConfig: LLM_CONFIG,
        attribution: { userId: "u1", importId: 7, stageId: 3 },
        cache,
        completion,
        recordCost,
    });

    assert.equal(result.status, "resolved");
    assert.equal(result.roles.get("c1"), "quote");
    assert.equal(result.roles.get("c2"), "normal");
    assert.equal(result.info.provider, LLM_CONFIG.provider);
    assert.equal(result.info.model, LLM_CONFIG.model);
    assert.equal(result.info.reasoning_effort, LLM_CONFIG.reasoning_effort);
    assert.equal(result.info.prompt_version, MARKDOWN_STRUCTURE_PROMPT_VERSION);
    assert.equal(result.info.batches, 1);
    assert.equal(result.info.llm_cache_hits, 0);
    assert.equal(result.info.input_tokens, 12);
    assert.equal(result.info.output_tokens, 4);
    assert.equal(result.info.cost_usd, 0.01);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].response_format.type, "json_schema");
    assert.equal(costs.length, 1);
    assert.equal(costs[0].attribution.operation, MARKDOWN_STRUCTURE_OPERATION);
    assert.equal(costs[0].attribution.importId, 7);
    assert.equal(costs[0].attribution.stageId, 3);
    assert.equal(objects.size, 1);

    const cached = await resolveStructureCandidates({
        candidates: CANDIDATES,
        bookTitle: "Un livre",
        llmConfig: LLM_CONFIG,
        attribution: { userId: "u1", importId: 7, stageId: 3 },
        cache,
        completion: async () => {
            throw new Error("completion must not run on a cache hit");
        },
        recordCost: async () => {
            throw new Error("cost must not be recorded on a cache hit");
        },
    });

    assert.equal(cached.status, "resolved");
    assert.equal(cached.roles.get("c1"), "quote");
    assert.equal(cached.roles.get("c2"), "normal");
    assert.equal(cached.info.llm_cache_hits, 1);
    assert.equal(cached.info.input_tokens, 12);
    assert.equal(cached.info.cost_usd, 0);
});

test("sends one request per bounded candidate batch", async () => {
    const { cache, objects } = createCache();
    let calls = 0;
    const completion = async ({ body }) => {
        calls += 1;
        const payload = JSON.parse(body.messages[1].content);

        return {
            text: JSON.stringify({
                blocks: payload.candidates.map((candidate) => ({ id: candidate.id, role: "normal" })),
            }),
            finish_reason: "stop",
            usage: { input_tokens: 5, output_tokens: 2, cached_input_tokens: 0 },
        };
    };
    const result = await resolveStructureCandidates({
        candidates: CANDIDATES,
        llmConfig: LLM_CONFIG,
        maxCandidatesPerRequest: 1,
        cache,
        completion,
        recordCost: async () => ({ cost_usd: 0.001, cost_basis: "list_price" }),
    });

    assert.equal(result.status, "resolved");
    assert.equal(result.info.batches, 2);
    assert.equal(calls, 2);
    assert.equal(objects.size, 2);
    assert.equal(result.roles.size, 2);
    assert.equal(result.info.input_tokens, 10);
});
