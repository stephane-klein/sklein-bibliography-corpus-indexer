import { createHash } from "node:crypto";

import {
    buildImportStageCache,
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
import { beginImportTask, finishImportTask } from "./tasks.js";

export const EMBEDDING_INPUT_FORMAT = "heading_path_quote_text_v2";
export const EMBEDDING_INPUT_TYPE = "document";
export const EMBEDDING_STRATEGY = "standard";
const COST_BASIS = "list_price";
const MAX_TEXTS_PER_REQUEST = 128;
const MAX_CHARS_PER_REQUEST = 200_000;
const EMBEDDINGS_CODE_VERSION = "2";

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
        !manifest.source_file.startsWith("books/") ||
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

export async function runEmbeddingsStage({ importRecord, stageRecord, checkpoint }) {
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
    const sidecarKeys = await listImportObjectKeys({ prefix: `${chunksStage.artifact_prefix}markdown/` });
    const sidecarFiles = await Promise.all(
        sidecarKeys
            .filter((key) => key.endsWith(".md.yaml"))
            .sort()
            .map(async (key) => {
                const relativePath = key.slice(`${chunksStage.artifact_prefix}markdown/`.length, -".yaml".length);
                const document = parseYaml(await readImportObjectText(key));
                const validated = validateChunkSidecar(relativePath, document);
                return { relativePath, ...validated };
            }),
    );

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

    const totals = { tokens: 0, costUsd: 0, costPriced: true, costBasis: COST_BASIS, pricePerMillionTokensUsd: null };
    let batchCount = 0;
    let cacheHitBatches = 0;
    let cacheHitFiles = 0;
    let taskCount = 0;

    for (const plan of plans) {
        const sidecarKey = `${cache.artifactPrefix}markdown/${plan.relativePath}.yaml`;
        const binaryKey = `${cache.artifactPrefix}markdown/${plan.relativePath}.embeddings.bin`;
        const fileCached = existingKeys.has(sidecarKey) && existingKeys.has(binaryKey);

        await checkpoint();

        if (fileCached) {
            cacheHitFiles += 1;

            for (const batch of plan.batches) {
                batchCount += 1;
                cacheHitBatches += 1;
                taskCount += 1;
                await checkpoint();
                await finishImportTask({
                    stageId: stageRecord.id,
                    position: batch.position,
                    title: `${plan.relativePath} [batch ${batch.index + 1}/${plan.batches.length}]`,
                    cacheKey: batch.cacheHash,
                    result: {
                        path: plan.relativePath,
                        batch: batch.index,
                        chunks: batch.chunks.length,
                        cache_hit: true,
                    },
                });
                await checkpoint();
            }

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
            batchCount += 1;
            taskCount += 1;
            const title = `${plan.relativePath} [batch ${batch.index + 1}/${plan.batches.length}]`;
            const batchKey = `${cache.artifactPrefix}batches/${batch.cacheHash.slice("sha256:".length)}.json`;
            const cached = existingKeys.has(batchKey);
            let entry;

            await checkpoint();
            await beginImportTask({
                stageId: stageRecord.id,
                position: batch.position,
                title,
                cacheKey: batch.cacheHash,
            });

            if (cached) {
                entry = JSON.parse(await readImportObjectText(batchKey));
                validateBatchCache(entry, batch, info, plan.relativePath);
                cacheHitBatches += 1;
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
                entry = batchCacheEntry(plan.relativePath, batch, result);
                await writeImportObjectText(batchKey, JSON.stringify(entry), {
                    contentType: "application/json; charset=utf-8",
                });
                existingKeys.add(batchKey);
            }

            embeddings.push(...entry.embeddings);
            addUsage(fileTotals, entry.usage);
            totals.tokens += entry.usage?.tokens ?? 0;
            if (typeof entry.usage?.cost_usd !== "number") totals.costPriced = false;
            else totals.costUsd += entry.usage.cost_usd;
            if (typeof entry.usage?.cost_basis === "string" && entry.usage.cost_basis.trim()) {
                totals.costBasis = entry.usage.cost_basis;
            }
            if (typeof entry.usage?.price_per_million_tokens_usd === "number") {
                totals.pricePerMillionTokensUsd = entry.usage.price_per_million_tokens_usd;
            }

            await finishImportTask({
                stageId: stageRecord.id,
                position: batch.position,
                title,
                cacheKey: batch.cacheHash,
                result: {
                    path: plan.relativePath,
                    batch: batch.index,
                    chunks: batch.chunks.length,
                    cache_hit: cached,
                    tokens: entry.usage?.tokens ?? 0,
                    cost_usd: entry.usage?.cost_usd ?? null,
                },
            });
            await checkpoint();
        }

        if (embeddings.length !== plan.chunks.length) {
            throw new Error(
                `Expected ${plan.chunks.length} vectors for ${plan.relativePath}, got ${embeddings.length}`,
            );
        }

        const header = buildHeader({ info, chunks: plan.chunks, totals: fileTotals });
        const encoded = encodeEmbeddingsFile({ header, embeddings });

        // Verify the binary before publishing the sidecar and marking the file
        // complete on a retry.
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
        batches: batchCount,
        chunks: plans.reduce((total, plan) => total + plan.chunks.length, 0),
        tokens: totals.tokens,
        cost_usd: totals.costPriced ? roundUsd(totals.costUsd) : null,
        cost_basis: totals.costBasis,
        cost_partial: !totals.costPriced,
        cache_hits: cacheHitFiles,
        cache_hit_batches: cacheHitBatches,
        cache_hit: plans.length > 0 && cacheHitFiles === plans.length,
        artifacts: ["markdown/"],
        tasks: taskCount,
    };

    return {
        cacheKey: cache.cacheKey,
        artifactPrefix: cache.artifactPrefix,
        result,
    };
}
