import {
    buildChatBody,
    buildLlmCacheKey,
    downloadBatchOutput,
    parseBatchOutput,
    recordLlmCost,
    resolveLlmConfig,
    sendChatCompletion,
    submitBatchJob,
    waitForBatchJob,
} from "#lib/server/llm.js";
import { buildImportStageCache, importObjectExists, readImportObjectText, writeImportObjectText } from "./cache.js";
import { dumpYaml, parseYaml } from "./metadata.js";
import { loadSucceededImportStage } from "./stage-inputs.js";
import { beginImportTask, finishImportTask } from "./tasks.js";
import {
    TOC_REVIEW_OPERATION,
    TOC_REVIEW_PROMPT_VERSION,
    buildTocReviewPrompt,
    listTocEntries,
    parseTocReviewJson,
    tocReviewStats,
    validateTocReviewOutput,
} from "./toc-review.js";

const TOC_REVIEW_CODE_VERSION = "1";
const TOC_NAME = "toc.yaml";
const BATCH_JOB_NAME = "batch-job.json";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

function readReviewedToc(document) {
    if (!document || !Array.isArray(document.toc)) {
        throw new Error("toc_review toc.yaml has no toc list");
    }

    return document.toc;
}

function parseLlmCacheEntry(text, { config, requestHash }) {
    let entry;

    try {
        entry = JSON.parse(text);
    } catch (error) {
        throw new Error(`Cached LLM response is not valid JSON: ${error.message}`, { cause: error });
    }

    if (
        !entry ||
        entry.provider !== config.provider ||
        entry.model !== config.model ||
        entry.reasoning_effort !== config.reasoning_effort ||
        entry.request_hash !== requestHash ||
        !entry.content ||
        typeof entry.content !== "object" ||
        Array.isArray(entry.content)
    ) {
        throw new Error("Cached LLM response does not match this request");
    }

    return entry;
}

function readBatchJobRecord(text, requestHash) {
    let record;

    try {
        record = JSON.parse(text);
    } catch (error) {
        throw new Error(`Cached batch job record is not valid JSON: ${error.message}`, { cause: error });
    }

    if (!record || typeof record.job_id !== "string" || record.job_id === "" || record.request_hash !== requestHash) {
        throw new Error("Cached batch job record does not match this request");
    }

    return record;
}

function buildUsageSummary(usage, defaultCostBasis = null) {
    if (!usage) {
        return {
            input_tokens: 0,
            output_tokens: 0,
            cached_input_tokens: 0,
            tokens: 0,
            cost_usd: 0,
            cost_basis: defaultCostBasis,
            price_per_million_input_usd: null,
            price_per_million_output_usd: null,
            price_per_million_cached_input_usd: null,
        };
    }

    return {
        input_tokens: usage.input_tokens ?? 0,
        output_tokens: usage.output_tokens ?? 0,
        cached_input_tokens: usage.cached_input_tokens ?? 0,
        tokens: (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0),
        cost_usd: usage.cost_usd ?? null,
        cost_basis: usage.cost_basis ?? defaultCostBasis,
        price_per_million_input_usd: usage.price_per_million_input_usd ?? null,
        price_per_million_output_usd: usage.price_per_million_output_usd ?? null,
        price_per_million_cached_input_usd: usage.price_per_million_cached_input_usd ?? null,
    };
}

async function resolveReviewedToc({
    llmConfig,
    metadataConfig,
    importRecord,
    stageRecord,
    rawToc,
    tocRaw,
    stageCache,
    checkpoint,
    signal,
}) {
    const flatEntries = listTocEntries(rawToc);

    if (flatEntries.length === 0) {
        return { reviewedToc: [], usage: null, llmCacheHit: false, batchJobId: null };
    }

    if (llmConfig.api_key === "") {
        throw new Error("SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY is not configured");
    }

    const prompt = buildTocReviewPrompt({
        bookTitle: metadataConfig?.title ?? tocRaw.title ?? "",
        toc: rawToc,
    });
    const body = buildChatBody({
        config: llmConfig,
        messages: prompt.messages,
        responseFormat: prompt.responseFormat,
        maxTokens: prompt.maxTokens,
    });
    const llmCache = buildLlmCacheKey({
        provider: llmConfig.provider,
        model: llmConfig.model,
        promptVersion: TOC_REVIEW_PROMPT_VERSION,
        request: body,
    });

    await checkpoint();

    if (await importObjectExists(llmCache.path)) {
        const entry = parseLlmCacheEntry(await readImportObjectText(llmCache.path), {
            config: llmConfig,
            requestHash: llmCache.requestHash,
        });
        const reviewedToc = validateTocReviewOutput(entry.content, rawToc);

        return {
            reviewedToc,
            usage: { ...entry.usage, cost_usd: 0, cost_basis: entry.billing_basis },
            llmCacheHit: true,
            batchJobId: null,
        };
    }

    const batch = importRecord.llm_batch_enabled === true;
    const billingBasis = batch ? "batch" : "list_price";
    let result;
    let batchJobId = null;

    if (batch) {
        const batchRecordKey = `${stageCache.artifactPrefix}${BATCH_JOB_NAME}`;
        let jobId;

        if (await importObjectExists(batchRecordKey)) {
            const record = readBatchJobRecord(await readImportObjectText(batchRecordKey), llmCache.requestHash);
            jobId = record.job_id;
        } else {
            const job = await submitBatchJob({ config: llmConfig, body, signal });
            jobId = job.id;
            await writeImportObjectText(
                batchRecordKey,
                JSON.stringify({ job_id: jobId, request_hash: llmCache.requestHash }),
                { contentType: JSON_CONTENT_TYPE },
            );
            await checkpoint();
        }

        batchJobId = jobId;
        const job = await waitForBatchJob({
            config: llmConfig,
            jobId,
            signal,
            checkpoint,
        });
        const outputText = await downloadBatchOutput({
            config: llmConfig,
            fileId: job.output_file,
            signal,
        });
        result = parseBatchOutput({ text: outputText });
    } else {
        result = await sendChatCompletion({ config: llmConfig, body, signal });
    }

    const cost = await recordLlmCost({
        config: llmConfig,
        usage: result.usage,
        billingBasis,
        attribution: {
            userId: importRecord.owner_user_id ?? null,
            origin: "import",
            operation: TOC_REVIEW_OPERATION,
            importId: importRecord.id,
            stageId: stageRecord.id,
        },
    });
    const parsedContent = parseTocReviewJson(result.text);
    const reviewedToc = validateTocReviewOutput(parsedContent, rawToc);
    const usage = {
        ...result.usage,
        cost_usd: cost.cost_usd,
        cost_basis: cost.cost_basis,
        price_per_million_input_usd: cost.price_per_million_input_usd,
        price_per_million_output_usd: cost.price_per_million_output_usd,
        price_per_million_cached_input_usd: cost.price_per_million_cached_input_usd,
    };

    await writeImportObjectText(
        llmCache.path,
        JSON.stringify({
            provider: llmConfig.provider,
            model: llmConfig.model,
            reasoning_effort: llmConfig.reasoning_effort,
            prompt_version: TOC_REVIEW_PROMPT_VERSION,
            request_hash: llmCache.requestHash,
            billing_basis: billingBasis,
            finish_reason: result.finish_reason,
            content: parsedContent,
            usage,
        }),
        { contentType: JSON_CONTENT_TYPE },
    );
    await checkpoint();

    return { reviewedToc, usage, llmCacheHit: false, batchJobId };
}

export async function runTocReviewStage({ importRecord, stageRecord, checkpoint, signal }) {
    const metadataStage = await loadSucceededImportStage(importRecord.id, "metadata");
    const metadataConfig = parseYaml(await readImportObjectText(`${metadataStage.artifact_prefix}config.yaml`));
    const tocRaw = parseYaml(await readImportObjectText(`${metadataStage.artifact_prefix}toc.raw.yaml`));

    if (!tocRaw || !Array.isArray(tocRaw.toc)) {
        throw new Error("Metadata toc.raw.yaml has no toc list");
    }

    const llmConfig = resolveLlmConfig();
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "toc_review",
        options: {
            metadata_cache_key: metadataStage.cache_key,
            provider: llmConfig.provider,
            model: llmConfig.model,
            reasoning_effort: llmConfig.reasoning_effort,
            prompt_version: TOC_REVIEW_PROMPT_VERSION,
        },
        codeVersion: TOC_REVIEW_CODE_VERSION,
    });

    await checkpoint();

    const tocKey = `${cache.artifactPrefix}${TOC_NAME}`;
    const batchEnabled = importRecord.llm_batch_enabled === true;
    const defaultCostBasis = batchEnabled ? "batch" : "list_price";

    if (await importObjectExists(tocKey)) {
        const reviewedToc = readReviewedToc(parseYaml(await readImportObjectText(tocKey)));
        const stats = tocReviewStats({ rawToc: tocRaw.toc, reviewedToc });

        await finishImportTask({
            stageId: stageRecord.id,
            position: 0,
            title: TOC_NAME,
            cacheKey: cache.cacheKey,
            result: { path: TOC_NAME, cache_hit: true, ...stats },
        });

        return {
            cacheKey: cache.cacheKey,
            artifactPrefix: cache.artifactPrefix,
            result: {
                provider: llmConfig.provider,
                model: llmConfig.model,
                reasoning_effort: llmConfig.reasoning_effort,
                prompt_version: TOC_REVIEW_PROMPT_VERSION,
                batch: batchEnabled,
                batch_job_id: null,
                ...stats,
                cache_hit: true,
                llm_cache_hit: null,
                ...buildUsageSummary(null, defaultCostBasis),
                artifacts: [TOC_NAME],
                tasks: 1,
            },
        };
    }

    await beginImportTask({
        stageId: stageRecord.id,
        position: 0,
        title: TOC_NAME,
        cacheKey: cache.cacheKey,
    });

    const reviewed = await resolveReviewedToc({
        llmConfig,
        metadataConfig,
        importRecord,
        stageRecord,
        rawToc: tocRaw.toc,
        tocRaw,
        stageCache: cache,
        checkpoint,
        signal,
    });
    const stats = tocReviewStats({ rawToc: tocRaw.toc, reviewedToc: reviewed.reviewedToc });

    await writeImportObjectText(tocKey, dumpYaml({ title: tocRaw.title, toc: reviewed.reviewedToc }));
    await checkpoint();

    const result = {
        provider: llmConfig.provider,
        model: llmConfig.model,
        reasoning_effort: llmConfig.reasoning_effort,
        prompt_version: TOC_REVIEW_PROMPT_VERSION,
        batch: batchEnabled,
        batch_job_id: reviewed.batchJobId,
        ...stats,
        cache_hit: false,
        llm_cache_hit: reviewed.llmCacheHit,
        ...buildUsageSummary(reviewed.usage, defaultCostBasis),
        artifacts: [TOC_NAME],
        tasks: 1,
    };

    await finishImportTask({
        stageId: stageRecord.id,
        position: 0,
        title: TOC_NAME,
        cacheKey: cache.cacheKey,
        result: {
            path: TOC_NAME,
            cache_hit: false,
            llm_cache_hit: reviewed.llmCacheHit,
            ...stats,
        },
    });

    return {
        cacheKey: cache.cacheKey,
        artifactPrefix: cache.artifactPrefix,
        result,
    };
}
