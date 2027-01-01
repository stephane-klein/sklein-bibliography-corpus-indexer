import assert from "node:assert/strict";
import test from "node:test";

import { findRoles } from "../../../../src/lib/server/imports/converters/epub/roles.js";

const blocks = (count, prefix = "Block") =>
    Array.from({ length: count }, (_, index) => ({
        element: {},
        text: `${prefix} ${index + 1}`,
        style: "bold",
        className: "x",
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

// answer(ids, callNumber) gives the roles of one answer.
function fakeLlm(answer = (ids) => Object.fromEntries(ids.map((id) => [id, "heading_1"]))) {
    const calls = [];

    return {
        calls,
        model: "test-model",
        checkBudget: () => {},
        askJson: async (request) => {
            calls.push(request);

            const ids = request.user.blocks.flatMap(({ id }) => (id ? [id] : []));

            return { data: { roles: answer(ids, calls.length) }, cost: 0.001 };
        },
    };
}

async function label(chapters, { llm, cache = memoryCache(), onProgress = () => {} }) {
    const report = { cost_usd: 0, role_errors: [] };
    const roles = await findRoles(chapters, { title: "Book", llm, cache, onProgress, report });

    return { roles, report };
}

test("gives no role without a model", async () => {
    const { roles, report } = await label([{ title: "One", blocks: blocks(2) }], { llm: null });

    assert.equal(roles.size, 0);
    assert.equal(report.cost_usd, 0);
});

test("asks the model per chapter, cuts a long chapter and caches the answers", async () => {
    const cache = memoryCache();
    const llm = fakeLlm();
    const progress = [];
    const chapters = [
        { title: "One", blocks: blocks(101) },
        { title: "Two", blocks: blocks(1, "Other") },
    ];
    const first = await label(chapters, { llm, cache, onProgress: (event) => progress.push(event) });
    const requests = llm.calls.map(({ user }) => user);

    assert.deepEqual(
        requests.map(({ chapter, blocks: items }) => [chapter, items.length]),
        [
            ["One", 100],
            ["One", 1],
            ["Two", 1],
        ],
    );
    assert.deepEqual(requests[1].previous, ["Block 99", "Block 100"]);
    assert.deepEqual(requests[2].blocks, [{ id: "1", text: "Other 1", style: "bold", class: "x" }]);
    assert.equal(first.roles.size, 102);
    assert.equal(first.roles.get(chapters[1].blocks[0]), "heading_1");
    assert.equal(first.report.cost_usd, 0.003);
    assert.equal(progress.at(-1).done, 102);
    assert.equal(cache.values.get("roles/0001").prompt_version, "epub-roles-v2");

    llm.calls.length = 0;

    const second = await label(chapters, { llm, cache });

    assert.equal(llm.calls.length, 0);
    assert.equal(second.roles.size, 102);
});

test("sends a known heading as context and asks no role for it", async () => {
    const llm = fakeLlm();
    const chapters = [{ title: "One", blocks: [{ element: null, text: "Known" }, ...blocks(1)] }];
    const { roles } = await label(chapters, { llm });

    assert.deepEqual(llm.calls[0].user.blocks[0], { heading: "Known" });
    assert.equal(roles.size, 1);
});

test("asks again for the blocks without a role", async () => {
    const llm = fakeLlm((_ids, call) => (call === 1 ? { 1: "normal", 2: "sideways" } : { 2: "callout", 3: "quote" }));
    const { roles, report } = await label([{ title: "One", blocks: blocks(3) }], { llm });

    assert.deepEqual(llm.calls[1].user.answer_only_for_ids, ["2", "3"]);
    assert.deepEqual([...roles.values()], ["normal", "callout", "quote"]);
    assert.deepEqual(report.role_errors, []);
    assert.equal(report.cost_usd, 0.002);
});

test("leaves the whole group to the rules after two incomplete answers", async () => {
    const cache = memoryCache();
    const llm = fakeLlm(() => ({ 1: "callout" }));
    const { roles, report } = await label([{ title: "One", blocks: blocks(2) }], { llm, cache });

    assert.equal(llm.calls.length, 2);
    assert.equal(roles.size, 0);
    assert.deepEqual(report.role_errors, ["One: no usable role for 1 blocks"]);
    assert.equal(report.cost_usd, 0.002);
    assert.equal(cache.values.size, 0);
});

test("checks the budget before a call", async () => {
    const llm = {
        ...fakeLlm(),
        checkBudget: () => {
            throw new Error("budget reached");
        },
    };

    await assert.rejects(label([{ title: "One", blocks: blocks(1) }], { llm }), /budget reached/);
    assert.equal(llm.calls.length, 0);
});
