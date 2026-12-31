import assert from "node:assert/strict";
import test from "node:test";

import { createConversionProgress } from "../../src/lib/server/imports/book-conversion.js";
import { createStageProgress } from "../../src/lib/server/imports/stage-progress.js";

function createRecorder(save) {
    const written = [];
    const clock = { time: 0 };
    const progress = createStageProgress("1", {
        save: save ?? (async (_, value) => written.push(value)),
        now: () => clock.time,
        intervalMs: 2000,
    });

    return { written, clock, progress };
}

test("writes a new step at once, then waits between two writes", async () => {
    const { written, clock, progress } = createRecorder();

    progress.report({ step: "pages", done: 1 });
    progress.report({ step: "pages", done: 2 });
    clock.time = 2000;
    progress.report({ step: "pages", done: 3 });
    progress.report({ step: "pages", done: 4 });
    progress.report({ step: "assembly" });
    await progress.flush();

    assert.deepEqual(written, [{ step: "pages", done: 1 }, { step: "pages", done: 3 }, { step: "assembly" }]);
});

test("flush writes the last progress", async () => {
    const { written, progress } = createRecorder();

    progress.report({ step: "pages", done: 1 });
    progress.report({ step: "pages", done: 2 });
    await progress.flush();
    await progress.flush();

    assert.deepEqual(written.at(-1), { step: "pages", done: 2 });
    assert.equal(written.length, 2);
});

test("a write that fails does not stop the stage", async () => {
    const { progress } = createRecorder(async () => {
        throw new Error("no database");
    });

    progress.report({ step: "pages", done: 1 });
    await progress.flush();
});

test("counts the pages from the cache, the pages to check and the cost of the run", () => {
    const reports = [];
    const onProgress = createConversionProgress((progress) => reports.push(progress));
    const record = (values) => ({ cost_usd: 0.5, suspects: [], structure: [], ...values });

    onProgress({ stage: "pages", done: 1, total: 2, isCached: true, record: record() });
    onProgress({ stage: "pages", done: 2, total: 2, isCached: false, record: record({ structure: ["problem"] }) });
    onProgress({ stage: "assembly" });

    assert.deepEqual(reports, [
        { step: "pages", done: 1, total: 2, cached: 1, flagged: 0, cost_usd: 0 },
        { step: "pages", done: 2, total: 2, cached: 1, flagged: 1, cost_usd: 0.5 },
        { step: "assembly" },
    ]);
});
