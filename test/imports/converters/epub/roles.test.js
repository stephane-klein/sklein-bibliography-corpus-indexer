import assert from "node:assert/strict";
import test from "node:test";

import { findRoles } from "../../../../src/lib/server/imports/converters/epub/roles.js";

const candidates = (count) =>
    Array.from({ length: count }, (_, index) => ({
        id: `c${index + 1}`,
        kind: "heading",
        tag: "p",
        classes: ["subtitle"],
        text: `Block ${index + 1}`,
        style: {},
        context_before: "",
        context_after: "",
        section_title: "Chapter",
        href: "chapter.xhtml",
    }));

function memoryCache() {
    const values = new Map();

    return {
        values,
        get: async (key) => values.get(key),
        set: async (key, value) => {
            values.set(key, value);
        },
    };
}

function fakeLlm(role = "heading_1") {
    const calls = [];

    return {
        calls,
        model: "test-model",
        checkBudget: () => {},
        askJson: async (request) => {
            calls.push(request);

            return {
                data: {
                    roles: Object.fromEntries(request.user.blocks.map(({ id }) => [id, role])),
                },
                cost: 0.001,
            };
        },
    };
}

test("keeps ambiguous blocks as paragraphs without a model", async () => {
    const report = { unclear_blocks: 0, cost_usd: 0, role_errors: [] };
    const roles = await findRoles(candidates(2), {
        title: "Book",
        llm: null,
        cache: memoryCache(),
        onProgress: () => {},
        report,
    });

    assert.equal(roles.size, 0);
    assert.equal(report.unclear_blocks, 2);
    assert.equal(report.cost_usd, 0);
});

test("asks the model per batch, caches the answer and reports its cost", async () => {
    const cache = memoryCache();
    const llm = fakeLlm("heading_1");
    const progress = [];

    const firstReport = { unclear_blocks: 0, cost_usd: 0, role_errors: [] };
    const first = await findRoles(candidates(41), {
        title: "  Un   livre ",
        llm,
        cache,
        onProgress: (event) => progress.push(event),
        report: firstReport,
    });

    assert.equal(llm.calls.length, 2);
    assert.ok(llm.calls[0].system.includes("classify blocks"));
    assert.equal(llm.calls[0].user.book_title, "  Un   livre ");
    assert.equal(llm.calls[0].user.blocks.length, 40);
    assert.equal(llm.calls[1].user.blocks.length, 1);
    assert.equal(llm.calls[0].maxTokens, 4000);
    assert.equal(first.get("c41"), "heading_1");
    assert.equal(first.size, 41);
    assert.equal(firstReport.unclear_blocks, 41);
    assert.equal(firstReport.cost_usd, 0.002);
    assert.equal(progress.length, 2);
    assert.deepEqual([...cache.values.keys()], ["roles/0001", "roles/0002"]);
    assert.equal(cache.values.get("roles/0001").prompt_version, "epub-roles-v1");
    assert.equal(cache.values.get("roles/0001").model, "test-model");

    llm.calls.length = 0;
    const secondReport = { unclear_blocks: 0, cost_usd: 0, role_errors: [] };
    const second = await findRoles(candidates(41), {
        title: "  Un   livre ",
        llm,
        cache,
        onProgress: () => {},
        report: secondReport,
    });

    assert.equal(llm.calls.length, 0);
    assert.equal(second.size, 41);
    assert.equal(secondReport.cost_usd, 0.002);
    assert.equal(cache.values.size, 2);
});

test("records an invalid role answer and keeps the block as a paragraph", async () => {
    const cache = memoryCache();
    const report = { unclear_blocks: 0, cost_usd: 0, role_errors: [] };
    const llm = {
        model: "test-model",
        checkBudget: () => {},
        askJson: async () => ({ data: { roles: { c1: "sideways" } }, cost: 0.001 }),
    };
    const roles = await findRoles(candidates(1), {
        title: "Book",
        llm,
        cache,
        onProgress: () => {},
        report,
    });

    assert.equal(roles.size, 0);
    assert.equal(report.role_errors.length, 1);
    assert.match(report.role_errors[0], /invalid role/);
    assert.equal(report.cost_usd, 0.001);
    assert.equal(cache.values.size, 0);
});

test("checks the budget before a batch", async () => {
    const llm = {
        model: "test-model",
        checkBudget: () => {
            throw new Error("budget reached");
        },
        askJson: async () => {
            throw new Error("must not call the model");
        },
    };

    await assert.rejects(
        findRoles(candidates(1), {
            title: "Book",
            llm,
            cache: memoryCache(),
            onProgress: () => {},
            report: { unclear_blocks: 0, cost_usd: 0, role_errors: [] },
        }),
        /budget reached/,
    );
});
