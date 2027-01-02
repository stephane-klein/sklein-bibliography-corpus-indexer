import { createHash } from "node:crypto";

import { loadJobBatch } from "#lib/server/jobs/batches.js";
import {
    buildImportStageCache,
    importObjectExists,
    listImportObjectKeys,
    readImportObjectText,
    writeImportObjectBytes,
    writeImportObjectText,
} from "./cache.js";
import { embedTexts, getEmbeddingInfo } from "#lib/server/embedding.js";
import { embeddingTextOf, hashEmbeddingInputs } from "./embedding-inputs.js";
import { decodeEmbeddingsFile, encodeEmbeddingsFile, FORMAT, FORMAT_VERSION } from "./embeddings-file.js";
import { parseYaml } from "./metadata.js";
import { serializeSidecar, SIDECAR_SCHEMA_VERSION } from "./sidecar.js";
import { loadSucceededImportStage } from "./stage-inputs.js";
import { beginImportTask, finishImportTask, loadImportTasks, planImportTasks } from "./tasks.js";
import { buildImportStageBatchKey, startImportStageBatch } from "./stage-batch.js";
import {
    handleBatchChildPauseNow,
    handleBatchFinalizerError,
    loadBatchJobContext,
    readBatchJobPayload,
} from "./batch-jobs.js";
import { ImportCancelledError, ImportPauseNowError } from "./stage-context.js";
import { completeImportStage, failImportStage, pauseImportStageNow } from "./stage-state.js";

export const EMBEDDING_INPUT_FORMAT = "heading_path_quote_text_v2";
export const EMBEDDING_INPUT_TYPE = "document";
export const EMBEDDING_STRATEGY = "standard";
const COST_BASIS = "list_price";
const MAX_TEXTS_PER_REQUEST = 128;
const MAX_CHARS_PER_REQUEST = 200_000;
const EMBEDDINGS_CODE_VERSION = "2";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

export function splitEmbeddingTexts(texts) {
    const batches = [];
    let current = [];
    let currentChars = 0;

    for (const text of texts) {
        if (text.length > MAX_CHARS_PER_REQUEST) {
            throw new Error(`Embedding input exceeds ${MAX_CHARS_PER_REQUEST} characters`);
        }

        const batchIsFull =
            current.length >= MAX_TEXTS_PER_REQUEST || currentChars + text.length > MAX_CHARS_PER_REQUEST;

        if (current.length > 0 && batchIsFull) {
            batches.push(current);
            current = [];
            currentChars = 0;
        }

        current.push(text);
        currentChars += text.length;
    }

    if (current.length > 0) {
        batches.push(current);
    }

    return batches;
}

export function buildEmbeddingBatches(chunks) {
    const texts = chunks.map((chunk) => embeddingTextOf(chunk));
    const batches = splitEmbeddingTexts(texts);
    const result = [];
    let offset = 0;

    for (const batchTexts of batches) {
        const batchChunks = chunks.slice(offset, offset + batchTexts.length);
        result.push({ texts: batchTexts, chunks: batchChunks });
        offset += batchTexts.length;
    }

    return result;
}

function batchHash(texts) {
    return `sha256:${createHash("sha256").update(JSON.stringify(texts)).digest("hex")}`;
}

function roundUsd(value) {
    return Math.round(value * 1e9) / 1e9;
}

function validateChunkSidecar(relativePath, document) {
    if (!document || typeof document !== "object" || Array.isArray(document)) {
        throw new Error(`Sidecar must be a YAML object: ${relativePath}`);
    }

    const { manifest, chunks } = document;

    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
        throw new Error(`Sidecar has no manifest: ${relativePath}`);
    }

    if (manifest.type !== "manifest" || manifest.schema_version !== SIDECAR_SCHEMA_VERSION) {
        throw new Error(`Sidecar ${relativePath} is not a schema ${SIDECAR_SCHEMA_VERSION} manifest`);
    }

    if (
        typeof manifest.source_file !== "string" ||
        !/^(?:books|videos)\//.test(manifest.source_file) ||
        !manifest.source_file.endsWith(`/markdown/${relativePath}`)
    ) {
        throw new Error(`Sidecar source_file does not match ${relativePath}`);
    }

    if (!Array.isArray(chunks) || manifest.chunk_count !== chunks.length) {
        throw new Error(`Sidecar chunk_count does not match its chunks: ${relativePath}`);
    }

    return { manifest, chunks };
}

function addUsage(totals, usage) {
    totals.tokens += usage?.tokens ?? 0;

    if (typeof usage?.cost_usd === "number") {
        totals.costUsd += usage.cost_usd;
    } else {
        totals.costPriced = false;
    }

    if (typeof usage?.cost_basis === "string" && usage.cost_basis.trim()) {
        totals.costBasis = usage.cost_basis;
    }

    if (typeof usage?.price_per_million_tokens_usd === "number") {
        totals.pricePerMillionTokensUsd = usage.price_per_million_tokens_usd;
    }
}

function headerCost(totals) {
    return totals.costPriced && totals.pricePerMillionTokensUsd !== null ? roundUsd(totals.costUsd) : null;
}

function batchCacheEntry(relativePath, batch, result) {
    return {
        path: relativePath,
        provider: result.provider,
        model: result.model,
        dimension: result.dimension,
        input_format: EMBEDDING_INPUT_FORMAT,
        input_type: EMBEDDING_INPUT_TYPE,
        strategy: EMBEDDING_STRATEGY,
        chunk_count: batch.texts.length,
        embeddings: result.embeddings,
        usage: result.usage,
    };
}

function validateBatchCache(entry, batch, info, relativePath) {
    if (
        !entry ||
        entry.provider !== info.provider ||
        entry.model !== info.model ||
        entry.dimension !== info.dimension ||
        entry.input_format !== EMBEDDING_INPUT_FORMAT ||
        entry.input_type !== EMBEDDING_INPUT_TYPE ||
        entry.strategy !== EMBEDDING_STRATEGY ||
        entry.chunk_count !== batch.texts.length ||
        !Array.isArray(entry.embeddings) ||
        entry.embeddings.length !== batch.texts.length
    ) {
        throw new Error(`Batch cache does not match ${relativePath}`);
    }
}

function addManifestEmbeddingFields(manifest, info, relativePath) {
    const binaryName = `${relativePath.split("/").pop()}.embeddings.bin`;

    return {
        ...manifest,
        embedding_provider: info.provider,
        embedding_model: info.model,
        dimension: info.dimension,
        embedding_file: binaryName,
        embedding_format: FORMAT,
        embedding_input_format: EMBEDDING_INPUT_FORMAT,
        embedding_input_type: EMBEDDING_INPUT_TYPE,
        embedding_strategy: EMBEDDING_STRATEGY,
    };
}

function buildHeader({ info, chunks, totals }) {
    return {
        format: FORMAT,
        format_version: FORMAT_VERSION,
        provider: info.provider,
        model: info.model,
        dimension: info.dimension,
        chunk_count: chunks.length,
        source_content_chunks_hash: hashEmbeddingInputs(chunks),
        input_format: EMBEDDING_INPUT_FORMAT,
        input_type: EMBEDDING_INPUT_TYPE,
        strategy: EMBEDDING_STRATEGY,
        cost:
            headerCost(totals) === null
                ? null
                : {
                      amount_usd: headerCost(totals),
                      basis: totals.costBasis,
                      tokens: totals.tokens,
                      price_per_million_tokens_usd: totals.pricePerMillionTokensUsd,
                  },
    };
}

function batchTitle(relativePath, index, count) {
    return `${relativePath} [batch ${index + 1}/${count}]`;
}

async function loadChunkSidecarFiles(chunksArtifactPrefix) {
    const sidecarKeys = await listImportObjectKeys({ prefix: `${chunksArtifactPrefix}markdown/` });
    const keys = sidecarKeys.filter((key) => key.endsWith(".md.yaml")).sort();

    return await Promise.all(
        keys.map(async (key) => {
            const relativePath = key.slice(`${chunksArtifactPrefix}markdown/`.length, -".yaml".length);
            const document = parseYaml(await readImportObjectText(key));
            const validated = validateChunkSidecar(relativePath, document);
            return { relativePath, ...validated };
        }),
    );
}

export function buildEmbeddingPlans(sidecarFiles) {
    const plans = [];
    let nextPosition = 0;

    for (const file of sidecarFiles) {
        const batches = buildEmbeddingBatches(file.chunks);
        plans.push({
            ...file,
            batches: batches.map((batch, index) => ({
                ...batch,
                index,
                position: nextPosition++,
                cacheHash: batchHash(batch.texts),
            })),
        });
    }

    return plans;
}

export function buildEmbeddingTaskPlan({ plans, existingKeys, artifactPrefix }) {
    const tasks = [];
    const filePlans = [];

    for (const plan of plans) {
        const sidecarKey = `${artifactPrefix}markdown/${plan.relativePath}.yaml`;
        const binaryKey = `${artifactPrefix}markdown/${plan.relativePath}.embeddings.bin`;
        const fileCached = existingKeys.has(sidecarKey) && existingKeys.has(binaryKey);
        filePlans.push({ plan, fileCached });

        for (const batch of plan.batches) {
            const task = {
                position: batch.position,
                title: batchTitle(plan.relativePath, batch.index, plan.batches.length),
                cache_key: batch.cacheHash,
                state: fileCached ? "succeeded" : "pending",
            };

            if (fileCached) {
                task.result = {
                    path: plan.relativePath,
                    batch: batch.index,
                    chunks: batch.chunks.length,
                    cache_hit: true,
                };
            }

            tasks.push(task);
        }
    }

    return { tasks, filePlans };
}

export async function runEmbeddingsStage({ importRecord, stageRecord, checkpoint }) {
    if (stageRecord.batch_id) {
        const existingBatch = await loadJobBatch(stageRecord.batch_id);

        if (existingBatch && existingBatch.state === "running") {
            return { deferred: true, batchId: existingBatch.id };
        }
    }

    const chunksStage = await loadSucceededImportStage(importRecord.id, "chunks");
    const info = getEmbeddingInfo();
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "embeddings",
        options: {
            chunks_cache_key: chunksStage.cache_key,
            provider: info.provider,
            model: info.model,
            dimension: info.dimension,
            input_format: EMBEDDING_INPUT_FORMAT,
            input_type: EMBEDDING_INPUT_TYPE,
            strategy: EMBEDDING_STRATEGY,
        },
        codeVersion: EMBEDDINGS_CODE_VERSION,
    });

    await checkpoint();

    const existingKeys = new Set(await listImportObjectKeys({ prefix: cache.artifactPrefix }));
    const sidecarFiles = await loadChunkSidecarFiles(chunksStage.artifact_prefix);
    const plans = buildEmbeddingPlans(sidecarFiles);
    const taskPlan = buildEmbeddingTaskPlan({
        plans,
        existingKeys,
        artifactPrefix: cache.artifactPrefix,
    });

    await planImportTasks({ stageId: stageRecord.id, tasks: taskPlan.tasks });
    await checkpoint();

    const plannedTasks = await loadImportTasks(stageRecord.id);
    const taskByPosition = new Map(plannedTasks.map((task) => [task.position, task]));
    const jobs = [];

    for (const plan of plans) {
        for (const batch of plan.batches) {
            const task = taskByPosition.get(batch.position);

            if (task?.state === "succeeded") continue;

            jobs.push({
                importId: String(importRecord.id),
                stage: "embeddings",
                path: plan.relativePath,
                batchIndex: batch.index,
                batchCount: plan.batches.length,
                position: batch.position,
                cacheHash: batch.cacheHash,
            });
        }
    }

    const started = await startImportStageBatch({
        importId: importRecord.id,
        stage: "embeddings",
        batchKey: buildImportStageBatchKey({
            importId: importRecord.id,
            stage: "embeddings",
            previousBatchId: stageRecord.batch_id,
        }),
        cacheKey: cache.cacheKey,
        artifactPrefix: cache.artifactPrefix,
        jobKind: "import.embeddings.batch",
        jobQueue: "import",
        jobs,
        finalizeKind: "import.embeddings.finalize",
        finalizeQueue: "import",
        finalizePayload: { importId: String(importRecord.id), stage: "embeddings" },
        cancelPendingOnFailure: true,
    });

    if (!started.ok) {
        throw new Error(`embeddings stage could not start its batch: ${started.reason}`);
    }

    return { deferred: true, batchId: started.batch.id };
}

export async function runEmbeddingsBatchJob(payload, { job, signal } = {}) {
    const { importId, stage, path, position } = readBatchJobPayload(payload, {
        expectedStage: "embeddings",
        requirePath: true,
        requirePosition: true,
    });

    if (!Number.isInteger(payload?.batchIndex) || payload.batchIndex < 0) {
        throw new Error("payload.batchIndex must be a non-negative integer");
    }

    if (typeof payload?.cacheHash !== "string" || !/^sha256:[0-9a-f]{64}$/.test(payload.cacheHash)) {
        throw new Error("payload.cacheHash must use the sha256:<hex> format");
    }

    const context = await loadBatchJobContext({ importId, stage, signal });
    const { importRecord, stageRecord, checkpoint } = context;

    if (stageRecord.state !== "running") {
        return { status: "skipped", reason: "stage_not_running", importId, stage };
    }

    const tasks = await loadImportTasks(stageRecord.id);
    const task = tasks.find((entry) => entry.position === position);

    if (!task) {
        throw new Error(`No embeddings task at position ${position}`);
    }

    if (task.state === "succeeded") {
        return { status: "already_succeeded", path, batch: payload.batchIndex, result: task.result };
    }

    const batchIndex = payload.batchIndex;
    const cacheHash = payload.cacheHash;

    try {
        await checkpoint();

        const chunksStage = await loadSucceededImportStage(importRecord.id, "chunks");
        const file = validateChunkSidecar(
            path,
            parseYaml(await readImportObjectText(`${chunksStage.artifact_prefix}markdown/${path}.yaml`)),
        );
        const batches = buildEmbeddingBatches(file.chunks);
        const batch = batches[batchIndex];

        if (!batch) {
            throw new Error(`Embedding batch ${batchIndex} does not exist for ${path}`);
        }

        if (batchHash(batch.texts) !== cacheHash) {
            throw new Error(`Embedding batch hash mismatch for ${path} batch ${batchIndex}`);
        }

        const info = getEmbeddingInfo();
        const artifactPrefix = stageRecord.artifact_prefix;
        const batchKey = `${artifactPrefix}batches/${cacheHash.slice("sha256:".length)}.json`;

        await beginImportTask({
            stageId: stageRecord.id,
            position: task.position,
            title: task.title,
            cacheKey: task.cache_key,
        });

        let entry;
        let cacheHit = false;

        if (await importObjectExists(batchKey)) {
            entry = JSON.parse(await readImportObjectText(batchKey));
            validateBatchCache(entry, batch, info, path);
            cacheHit = true;
        } else {
            const result = await embedTexts(batch.texts, {
                inputType: EMBEDDING_INPUT_TYPE,
                attribution: {
                    userId: importRecord.owner_user_id ?? null,
                    origin: "import",
                    operation: "embedding",
                    importId: importRecord.id,
                    stageId: stageRecord.id,
                },
            });
            entry = batchCacheEntry(path, batch, result);
            await writeImportObjectText(batchKey, JSON.stringify(entry), {
                contentType: JSON_CONTENT_TYPE,
            });
            await checkpoint();
        }

        const taskResult = {
            path,
            batch: batchIndex,
            chunks: batch.chunks.length,
            cache_hit: cacheHit,
            tokens: entry.usage?.tokens ?? 0,
            cost_usd: entry.usage?.cost_usd ?? null,
        };

        await finishImportTask({
            stageId: stageRecord.id,
            position: task.position,
            title: task.title,
            cacheKey: task.cache_key,
            result: taskResult,
        });

        return taskResult;
    } catch (error) {
        if (error instanceof ImportCancelledError) {
            return { status: "cancelled", reason: "import_cancelled", importId, stage, path };
        }

        if (error instanceof ImportPauseNowError) {
            await handleBatchChildPauseNow({
                stageId: stageRecord.id,
                positions: [task.position],
                importId,
                stage,
                batchId: job?.batch_id ? String(job.batch_id) : null,
            });

            return { status: "paused", reason: "pause_now_requested", importId, stage, path };
        }

        const message = error instanceof Error ? (error.stack ?? error.message) : String(error);

        await finishImportTask({
            stageId: stageRecord.id,
            position: task.position,
            title: task.title,
            cacheKey: task.cache_key,
            state: "failed",
            result: task.result ?? {},
            error: message,
        });

        throw error;
    }
}

export async function runEmbeddingsFinalizeJob(payload, { job, signal } = {}) {
    const { importId, stage, batchId } = readBatchJobPayload(payload, { expectedStage: "embeddings" });

    if (!batchId) {
        throw new Error("embeddings finalizer requires payload.batchId");
    }

    const context = await loadBatchJobContext({ importId, stage, signal });
    const { importRecord, stageRecord, checkpoint } = context;

    if (["succeeded", "skipped"].includes(stageRecord.state)) {
        return { status: "already_completed", importId, stage };
    }

    if (stageRecord.state !== "running") {
        return { status: "skipped", reason: "stage_not_running", state: stageRecord.state, importId, stage };
    }

    try {
        await checkpoint();

        const batch = await loadJobBatch(batchId);

        if (!batch) {
            throw new Error(`embeddings batch ${batchId} not found`);
        }

        const failedCount = Number(batch.result?.failed ?? 0);

        if (failedCount > 0) {
            const failedJob = (batch.jobs ?? []).find(
                (entry) =>
                    entry.state === "failed" &&
                    entry.last_error &&
                    entry.last_error !== "cancelled because a batch sibling failed",
            );
            const message = `embeddings batch failed: ${failedJob?.last_error ?? batch.error ?? "unknown job failure"}`;

            await failImportStage(importId, stage, new Error(message));

            return { status: "failed", importId, stage, error: message };
        }

        const chunksStage = await loadSucceededImportStage(importRecord.id, "chunks");
        const info = getEmbeddingInfo();
        const artifactPrefix = stageRecord.artifact_prefix;
        const sidecarFiles = await loadChunkSidecarFiles(chunksStage.artifact_prefix);
        const plans = buildEmbeddingPlans(sidecarFiles);
        const existingKeys = new Set(await listImportObjectKeys({ prefix: artifactPrefix }));
        const tasks = await loadImportTasks(stageRecord.id);
        const totals = {
            tokens: 0,
            costUsd: 0,
            costPriced: true,
            costBasis: COST_BASIS,
            pricePerMillionTokensUsd: null,
        };
        let cacheHitFiles = 0;

        await checkpoint();

        for (const plan of plans) {
            const sidecarKey = `${artifactPrefix}markdown/${plan.relativePath}.yaml`;
            const binaryKey = `${artifactPrefix}markdown/${plan.relativePath}.embeddings.bin`;

            if (existingKeys.has(sidecarKey) && existingKeys.has(binaryKey)) {
                cacheHitFiles += 1;
                continue;
            }

            const embeddings = [];
            const fileTotals = {
                tokens: 0,
                costUsd: 0,
                costPriced: true,
                costBasis: COST_BASIS,
                pricePerMillionTokensUsd: null,
            };

            for (const batch of plan.batches) {
                await checkpoint();

                const batchKey = `${artifactPrefix}batches/${batch.cacheHash.slice("sha256:".length)}.json`;
                const entry = JSON.parse(await readImportObjectText(batchKey));
                validateBatchCache(entry, batch, info, plan.relativePath);
                embeddings.push(...entry.embeddings);
                addUsage(fileTotals, entry.usage);

                totals.tokens += entry.usage?.tokens ?? 0;
                if (typeof entry.usage?.cost_usd !== "number") {
                    totals.costPriced = false;
                } else {
                    totals.costUsd += entry.usage.cost_usd;
                }
                if (typeof entry.usage?.cost_basis === "string" && entry.usage.cost_basis.trim()) {
                    totals.costBasis = entry.usage.cost_basis;
                }
                if (typeof entry.usage?.price_per_million_tokens_usd === "number") {
                    totals.pricePerMillionTokensUsd = entry.usage.price_per_million_tokens_usd;
                }
            }

            if (embeddings.length !== plan.chunks.length) {
                throw new Error(
                    `Expected ${plan.chunks.length} vectors for ${plan.relativePath}, got ${embeddings.length}`,
                );
            }

            const header = buildHeader({ info, chunks: plan.chunks, totals: fileTotals });
            const encoded = encodeEmbeddingsFile({ header, embeddings });
            const decoded = decodeEmbeddingsFile(encoded);

            if (decoded.embeddings.length !== plan.chunks.length) {
                throw new Error(`Written embeddings file has the wrong chunk count for ${plan.relativePath}`);
            }

            await writeImportObjectBytes(binaryKey, encoded);
            const manifest = addManifestEmbeddingFields(plan.manifest, info, plan.relativePath);
            await writeImportObjectText(sidecarKey, serializeSidecar({ manifest, chunks: plan.chunks }));
            await checkpoint();
        }

        const result = {
            provider: info.provider,
            model: info.model,
            dimension: info.dimension,
            markdown_files: plans.length,
            batches: tasks.length,
            chunks: plans.reduce((total, plan) => total + plan.chunks.length, 0),
            tokens: totals.tokens,
            cost_usd: totals.costPriced ? roundUsd(totals.costUsd) : null,
            cost_basis: totals.costBasis,
            cost_partial: !totals.costPriced,
            cache_hits: cacheHitFiles,
            cache_hit_batches: tasks.filter((task) => task.result?.cache_hit === true).length,
            cache_hit: plans.length > 0 && cacheHitFiles === plans.length,
            artifacts: ["markdown/"],
            tasks: tasks.length,
        };
        const completed = await completeImportStage({
            importId,
            stage,
            cacheKey: stageRecord.cache_key,
            artifactPrefix,
            result,
        });

        return { status: "completed", importId, stage, result: completed };
    } catch (error) {
        if (error instanceof ImportCancelledError) {
            return { status: "cancelled", reason: "import_cancelled", importId, stage };
        }

        if (error instanceof ImportPauseNowError) {
            await pauseImportStageNow(importId, stage);

            return { status: "paused", reason: "pause_now_requested", importId, stage };
        }

        await handleBatchFinalizerError(error, { importId, stage, job });
        throw error;
    }
}
