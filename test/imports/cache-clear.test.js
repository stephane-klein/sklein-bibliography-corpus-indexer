import assert from "node:assert/strict";
import test from "node:test";

import {
    buildMarkdownCleanLlmCachePaths,
    clearImportCache,
    isValidCacheFilePath,
    planImportAllCacheClear,
    planImportStageCacheClear,
    planMarkdownCleanFileCacheClear,
} from "../../src/lib/server/imports/cache-clear.js";
import { resolveLlmConfig } from "../../src/lib/server/llm.js";

const STAGES = [
    {
        stage: "metadata",
        position: 1,
        state: "succeeded",
        cache_key: "sha256:metadata",
        artifact_prefix: "cache/source/metadata/metadata/",
    },
    {
        stage: "toc_review",
        position: 2,
        state: "skipped",
        cache_key: null,
        artifact_prefix: null,
    },
    {
        stage: "markdown",
        position: 3,
        state: "succeeded",
        cache_key: "sha256:markdown",
        artifact_prefix: "cache/source/markdown/markdown/",
    },
    {
        stage: "markdown_clean",
        position: 4,
        state: "succeeded",
        cache_key: "sha256:clean",
        artifact_prefix: "cache/source/markdown_clean/clean/",
    },
    {
        stage: "chunks",
        position: 5,
        state: "succeeded",
        cache_key: "sha256:chunks",
        artifact_prefix: "cache/source/chunks/chunks/",
    },
    {
        stage: "embeddings",
        position: 6,
        state: "succeeded",
        cache_key: "sha256:embeddings",
        artifact_prefix: "cache/source/embeddings/embeddings/",
    },
    {
        stage: "index",
        position: 7,
        state: "succeeded",
        cache_key: "sha256:index",
        artifact_prefix: "cache/source/index/index/",
    },
];

test("plans the markdown_clean stage cache and its downstream outputs", () => {
    assert.deepEqual(planImportStageCacheClear({ stages: STAGES, stage: "markdown_clean" }), {
        ok: true,
        targets: [
            { stage: "markdown_clean", prefix: "cache/source/markdown_clean/clean/" },
            { stage: "chunks", prefix: "cache/source/chunks/chunks/" },
            { stage: "embeddings", prefix: "cache/source/embeddings/embeddings/markdown/" },
        ],
    });
});

test("plans earlier stages with every non-empty downstream prefix", () => {
    assert.deepEqual(planImportStageCacheClear({ stages: STAGES, stage: "markdown" }), {
        ok: true,
        targets: [
            { stage: "markdown", prefix: "cache/source/markdown/markdown/" },
            { stage: "markdown_clean", prefix: "cache/source/markdown_clean/clean/" },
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
    assert.deepEqual(planImportStageCacheClear({ stages: STAGES, stage: "toc_review" }), {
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
            { stage: "markdown_clean", prefix: "cache/source/markdown_clean/clean/" },
            { stage: "chunks", prefix: "cache/source/chunks/chunks/" },
            { stage: "embeddings", prefix: "cache/source/embeddings/embeddings/" },
            { stage: "index", prefix: "cache/source/index/index/" },
        ],
    });
});

test("plans one markdown_clean file and its chunks and embeddings outputs", () => {
    assert.deepEqual(planMarkdownCleanFileCacheClear({ stages: STAGES, file: "chapter/01.md" }), {
        ok: true,
        keys: [
            {
                stage: "markdown_clean",
                key: "cache/source/markdown_clean/clean/markdown/chapter/01.md",
            },
            { stage: "chunks", key: "cache/source/chunks/chunks/markdown/chapter/01.md.yaml" },
            {
                stage: "embeddings",
                key: "cache/source/embeddings/embeddings/markdown/chapter/01.md.yaml",
            },
            {
                stage: "embeddings",
                key: "cache/source/embeddings/embeddings/markdown/chapter/01.md.embeddings.bin",
            },
        ],
    });

    const stagesWithoutDownstream = STAGES.map((row) =>
        row.stage === "chunks" || row.stage === "embeddings" ? { ...row, artifact_prefix: null } : row,
    );

    assert.deepEqual(planMarkdownCleanFileCacheClear({ stages: stagesWithoutDownstream, file: "01.md" }), {
        ok: true,
        keys: [
            {
                stage: "markdown_clean",
                key: "cache/source/markdown_clean/clean/markdown/01.md",
            },
        ],
    });
});

test("validates cache file paths", () => {
    assert.equal(isValidCacheFilePath("chapter/01.md"), true);
    assert.equal(isValidCacheFilePath(""), false);
    assert.equal(isValidCacheFilePath("/01.md"), false);
    assert.equal(isValidCacheFilePath("../01.md"), false);
    assert.equal(isValidCacheFilePath("chapter/../01.md"), false);
    assert.equal(isValidCacheFilePath("chapter//01.md"), false);
    assert.equal(isValidCacheFilePath("chapter\\01.md"), false);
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
    assert.deepEqual(await clearImportCache({ importId: "42", all: true, file: "01.md" }), {
        ok: false,
        reason: "file_cache_not_supported",
    });
    assert.deepEqual(await clearImportCache({ importId: "42", stage: "markdown", file: "01.md" }), {
        ok: false,
        reason: "file_cache_not_supported",
    });
    assert.deepEqual(await clearImportCache({ importId: "42", stage: "markdown", llm: true }), {
        ok: false,
        reason: "llm_cache_not_supported",
    });
    assert.deepEqual(await clearImportCache({ importId: "42", stage: "markdown_clean", file: "../01.md" }), {
        ok: false,
        reason: "invalid_cache_file",
    });
    assert.deepEqual(await clearImportCache({ importId: "0", stage: "markdown_clean" }), {
        ok: false,
        reason: "import_not_found",
    });
    assert.deepEqual(await clearImportCache({ importId: "42", stage: "unknown" }), {
        ok: false,
        reason: "unknown_stage",
    });
});

test("builds the shared LLM cache paths of one markdown_clean file", () => {
    const llmConfig = resolveLlmConfig({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY: "test-key" });
    const files = [
        { relativePath: "01.md", raw: "# One\n\nFirst paragraph.", frontmatter: {} },
        { relativePath: "02.md", raw: "# Two\n\nSecond paragraph.", frontmatter: {} },
    ];
    const context = { files, llmConfig, bookTitle: "Book", author: "Author" };
    const allPaths = buildMarkdownCleanLlmCachePaths(context);
    const firstFilePaths = buildMarkdownCleanLlmCachePaths({ ...context, relativePath: "01.md" });
    const secondFilePaths = buildMarkdownCleanLlmCachePaths({ ...context, relativePath: "02.md" });

    assert.equal(allPaths.length, 4);
    assert.equal(firstFilePaths.length, 2);
    assert.equal(secondFilePaths.length, 2);
    assert.deepEqual(allPaths, [...new Set([...firstFilePaths, ...secondFilePaths])].sort());
    assert.ok(firstFilePaths.every((path) => path.startsWith("cache/llm/mistral-mistral-5-nano/markdown-clean-v1/")));
    assert.ok(firstFilePaths.every((path) => !secondFilePaths.includes(path)));
});
