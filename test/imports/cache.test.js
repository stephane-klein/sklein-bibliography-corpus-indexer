import assert from "node:assert/strict";
import test from "node:test";

import { buildImportStageCache } from "../../src/lib/server/imports/cache.js";

const SOURCE = `sha256:${"a".repeat(64)}`;

test("builds a deterministic stage cache prefix", () => {
    const first = buildImportStageCache({
        sourceSha256: SOURCE,
        stage: "metadata",
        options: { b: 2, a: 1 },
    });
    const second = buildImportStageCache({
        sourceSha256: SOURCE,
        stage: "metadata",
        options: { a: 1, b: 2 },
    });

    assert.equal(first.cacheKey, second.cacheKey);
    assert.equal(first.artifactPrefix, second.artifactPrefix);
    assert.match(first.cacheKey, /^sha256:[0-9a-f]{64}$/);
    assert.match(first.artifactPrefix, /^cache\/a{64}\/metadata\/[0-9a-f]{64}\/$/);
});

test("changes the prefix when inputs, options or code version change", () => {
    const base = buildImportStageCache({ sourceSha256: SOURCE, stage: "metadata" });

    assert.notEqual(
        base.artifactPrefix,
        buildImportStageCache({ sourceSha256: `sha256:${"b".repeat(64)}`, stage: "metadata" }).artifactPrefix,
    );
    assert.notEqual(
        base.artifactPrefix,
        buildImportStageCache({ sourceSha256: SOURCE, stage: "markdown" }).artifactPrefix,
    );
    assert.notEqual(
        base.artifactPrefix,
        buildImportStageCache({ sourceSha256: SOURCE, stage: "metadata", options: { x: true } }).artifactPrefix,
    );
    assert.notEqual(
        base.artifactPrefix,
        buildImportStageCache({ sourceSha256: SOURCE, stage: "metadata", codeVersion: "2" }).artifactPrefix,
    );
});

test("rejects invalid source hashes and empty stages", () => {
    assert.throws(() => buildImportStageCache({ sourceSha256: "bad", stage: "metadata" }));
    assert.throws(() => buildImportStageCache({ sourceSha256: SOURCE, stage: "" }));
});
