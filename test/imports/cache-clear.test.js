import assert from "node:assert/strict";
import test from "node:test";

import {
    clearImportCache,
    planImportAllCacheClear,
    planImportStageCacheClear,
} from "../../src/lib/server/imports/cache-clear.js";

const STAGES = [
    {
        stage: "metadata",
        position: 1,
        state: "succeeded",
        cache_key: "sha256:metadata",
        artifact_prefix: "cache/source/metadata/metadata/",
    },
    {
        stage: "markdown",
        position: 2,
        state: "succeeded",
        cache_key: "sha256:markdown",
        artifact_prefix: "cache/source/markdown/markdown/",
    },
    {
        stage: "chunks",
        position: 3,
        state: "succeeded",
        cache_key: "sha256:chunks",
        artifact_prefix: "cache/source/chunks/chunks/",
    },
    {
        stage: "embeddings",
        position: 4,
        state: "succeeded",
        cache_key: "sha256:embeddings",
        artifact_prefix: "cache/source/embeddings/embeddings/",
    },
    {
        stage: "index",
        position: 5,
        state: "succeeded",
        cache_key: "sha256:index",
        artifact_prefix: "cache/source/index/index/",
    },
];

test("plans the markdown stage cache and its downstream outputs", () => {
    assert.deepEqual(planImportStageCacheClear({ stages: STAGES, stage: "markdown" }), {
        ok: true,
        targets: [
            { stage: "markdown", prefix: "cache/source/markdown/markdown/" },
            { stage: "chunks", prefix: "cache/source/chunks/chunks/" },
            { stage: "embeddings", prefix: "cache/source/embeddings/embeddings/markdown/" },
        ],
    });
});

test("plans earlier stages with every non-empty downstream prefix", () => {
    assert.deepEqual(planImportStageCacheClear({ stages: STAGES, stage: "metadata" }), {
        ok: true,
        targets: [
            { stage: "metadata", prefix: "cache/source/metadata/metadata/" },
            { stage: "markdown", prefix: "cache/source/markdown/markdown/" },
            { stage: "chunks", prefix: "cache/source/chunks/chunks/" },
            { stage: "embeddings", prefix: "cache/source/embeddings/embeddings/markdown/" },
        ],
    });
});

test("keeps the embeddings batches when clearing the embeddings stage", () => {
    assert.deepEqual(planImportStageCacheClear({ stages: STAGES, stage: "embeddings" }), {
        ok: true,
        targets: [{ stage: "embeddings", prefix: "cache/source/embeddings/embeddings/markdown/" }],
    });
});

test("rejects the index stage and a stage without a recorded prefix", () => {
    assert.deepEqual(planImportStageCacheClear({ stages: STAGES, stage: "index" }), {
        ok: false,
        reason: "stage_cache_not_supported",
    });

    const stagesWithoutMarkdownPrefix = STAGES.map((row) =>
        row.stage === "markdown" ? { ...row, artifact_prefix: null } : row,
    );

    assert.deepEqual(planImportStageCacheClear({ stages: stagesWithoutMarkdownPrefix, stage: "markdown" }), {
        ok: false,
        reason: "stage_cache_missing",
    });
    assert.deepEqual(planImportStageCacheClear({ stages: STAGES, stage: "unknown" }), {
        ok: false,
        reason: "stage_cache_not_supported",
    });
});

test("plans every recorded stage prefix for an all-cache clear", () => {
    assert.deepEqual(planImportAllCacheClear({ stages: STAGES }), {
        ok: true,
        targets: [
            { stage: "metadata", prefix: "cache/source/metadata/metadata/" },
            { stage: "markdown", prefix: "cache/source/markdown/markdown/" },
            { stage: "chunks", prefix: "cache/source/chunks/chunks/" },
            { stage: "embeddings", prefix: "cache/source/embeddings/embeddings/" },
            { stage: "index", prefix: "cache/source/index/index/" },
        ],
    });
});

test("rejects unsupported cache clear arguments before loading the import", async () => {
    assert.deepEqual(await clearImportCache({ importId: "42" }), {
        ok: false,
        reason: "invalid_cache_scope",
    });
    assert.deepEqual(await clearImportCache({ importId: "42", stage: "metadata", all: true }), {
        ok: false,
        reason: "invalid_cache_scope",
    });
    assert.deepEqual(await clearImportCache({ importId: "0", stage: "markdown" }), {
        ok: false,
        reason: "import_not_found",
    });
    assert.deepEqual(await clearImportCache({ importId: "42", stage: "unknown" }), {
        ok: false,
        reason: "unknown_stage",
    });
});

const SOURCE_SHA_A = `sha256:${"a".repeat(64)}`;
const SOURCE_HASH_A = "a".repeat(64);
const SOURCE_HASH_B = "b".repeat(64);
const LLM_KEYS = [
    `cache/${SOURCE_HASH_A}/llm/metadata.json`,
    `cache/${SOURCE_HASH_A}/llm/pages/0001.json`,
    `cache/llm/mistral-mistral-5-nano/openlibrary-match-v1/request.json`,
    `cache/${SOURCE_HASH_B}/llm/metadata.json`,
];

function createFakeStorage(initialKeys) {
    const keys = new Set(initialKeys);
    const deletedKeys = [];
    let deleteCalls = 0;

    return {
        keys,
        deletedKeys,
        get deleteCalls() {
            return deleteCalls;
        },
        async listKeys({ prefix }) {
            return [...keys].filter((key) => key.startsWith(prefix)).sort();
        },
        async deleteKeys(selectedKeys) {
            deleteCalls += 1;
            deletedKeys.push(...selectedKeys);

            for (const key of selectedKeys) {
                keys.delete(key);
            }

            return selectedKeys.length;
        },
    };
}

function fakeCacheDependencies(sourceSha256, storage, stages = []) {
    return {
        loadContext: async () => ({ ok: true, sourceSha256, stages }),
        listKeys: storage.listKeys,
        deleteKeys: storage.deleteKeys,
    };
}

test("clears only the LLM cache folder of the import book", async () => {
    const storage = createFakeStorage(LLM_KEYS);

    const result = await clearImportCache({
        importId: "42",
        all: true,
        llm: true,
        ...fakeCacheDependencies(SOURCE_SHA_A, storage),
    });

    assert.equal(result.ok, true);
    assert.equal(result.matched_llm_entries, 2);
    assert.equal(result.deleted_llm_entries, 2);
    assert.deepEqual([...storage.keys].sort(), [
        `cache/${SOURCE_HASH_B}/llm/metadata.json`,
        "cache/llm/mistral-mistral-5-nano/openlibrary-match-v1/request.json",
    ]);
});

test("llm=false leaves every LLM cache entry in place", async () => {
    const storage = createFakeStorage(LLM_KEYS);

    const result = await clearImportCache({
        importId: "42",
        all: true,
        llm: false,
        ...fakeCacheDependencies(SOURCE_SHA_A, storage),
    });

    assert.equal(result.ok, true);
    assert.equal(result.matched_llm_entries, 0);
    assert.equal(result.deleted_llm_entries, 0);
    assert.deepEqual(storage.deletedKeys, []);
    assert.deepEqual([...storage.keys].sort(), [...LLM_KEYS].sort());
});

test("dry_run=true deletes nothing", async () => {
    const storage = createFakeStorage(LLM_KEYS);

    const result = await clearImportCache({
        importId: "42",
        all: true,
        llm: true,
        dryRun: true,
        ...fakeCacheDependencies(SOURCE_SHA_A, storage),
    });

    assert.equal(result.ok, true);
    assert.equal(result.dry_run, true);
    assert.equal(result.matched_llm_entries, 2);
    assert.equal(result.deleted_llm_entries, 0);
    assert.equal(result.matched_objects, 2);
    assert.equal(result.deleted_objects, 0);
    assert.equal(storage.deleteCalls, 0);
    assert.deepEqual([...storage.keys].sort(), [...LLM_KEYS].sort());
});
