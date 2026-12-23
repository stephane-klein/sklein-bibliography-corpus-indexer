import {
    buildChatBody,
    buildLlmCacheKey,
    recordLlmCost,
    resolveLlmConfig,
    sendChatCompletion,
} from "#lib/server/llm.js";
import {
    buildImportStageCache,
    importObjectExists,
    listImportObjectKeys,
    readImportObjectText,
    writeImportObjectText,
} from "./cache.js";
import { loadMarkdownFiles } from "./book-files.js";
import { parseLlmCacheEntry } from "./llm-cache.js";
import {
    MARKDOWN_CLEAN_OPERATION,
    MARKDOWN_CLEAN_PROMPT_VERSION,
    MAX_CLEAN_OUTPUT_TOKENS,
    appendReportExamples,
    applyEdits,
    buildMarkdownCleanPrompt,
    chunkParagraphs,
    extractCleanableParagraphs,
    isTruncatedMarkdownCleanResponse,
    parseMarkdownCleanJson,
    readCleanEdits,
    renderCleanedDocument,
    splitMarkdownDocument,
    truncatedMarkdownCleanError,
} from "./markdown-clean.js";
import { markdownTitleOf } from "./markdown-files.js";
import { dumpYaml, parseYaml } from "./metadata.js";
import { loadSucceededImportStage } from "./stage-inputs.js";
import { beginImportTask, finishImportTask } from "./tasks.js";

const MARKDOWN_CLEAN_CODE_VERSION = "1";
const REPORT_NAME = "clean-report.yaml";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";
const MARKDOWN_CONTENT_TYPE = "text/markdown; charset=utf-8";
const COST_BASIS = "list_price";
const LEGACY_MAX_OUTPUT_TOKENS = 8_192;

function roundUsd(value) {
    return Math.round(value * 1e9) / 1e9;
}

function reportCostUsd(report) {
    return report.cost_usd === null || report.cost_usd === undefined ? null : Number(report.cost_usd);
}

function readReport(document) {
    if (!document || typeof document !== "object" || Array.isArray(document)) {
        throw new Error("markdown_clean report is not a YAML object");
    }

    return document;
}

function batchTitle(relativePath, index, count) {
    return `${relativePath} [batch ${index + 1}/${count}]`;
}

function reportResult(report, { provider, model, reasoningEffort, cacheHit, tasks }) {
    const inputTokens = Number(report.input_tokens ?? 0);
    const outputTokens = Number(report.output_tokens ?? 0);

    return {
        provider,
        model,
        reasoning_effort: reasoningEffort,
        prompt_version: MARKDOWN_CLEAN_PROMPT_VERSION,
        files: Number(report.files ?? 0),
        paragraphs: Number(report.paragraphs ?? 0),
        batches: Number(report.batches ?? 0),
        edits_applied: Number(report.edits_applied ?? 0),
        edits_rejected: Number(report.edits_rejected ?? 0),
        llm_cache_hits: Number(report.llm_cache_hits ?? 0),
        cache_hit: cacheHit,
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        cached_input_tokens: Number(report.cached_input_tokens ?? 0),
        tokens: inputTokens + outputTokens,
        cost_usd: reportCostUsd(report),
        cost_basis: COST_BASIS,
        artifacts: ["markdown/", REPORT_NAME],
        tasks,
    };
}

function buildRequest({ config, bookTitle, author, sectionTitle, paragraphs }) {
    const prompt = buildMarkdownCleanPrompt({ bookTitle, author, sectionTitle, paragraphs });
    const body = buildChatBody({
        config,
        messages: prompt.messages,
        responseFormat: prompt.responseFormat,
        maxTokens: prompt.maxTokens,
    });
    const cacheKey = buildLlmCacheKey({
        provider: config.provider,
        model: config.model,
        promptVersion: MARKDOWN_CLEAN_PROMPT_VERSION,
        request: body,
        ignoredFields: ["max_tokens"],
    });
    const legacyCacheKey = buildLlmCacheKey({
        provider: config.provider,
        model: config.model,
        promptVersion: MARKDOWN_CLEAN_PROMPT_VERSION,
        request: { ...body, max_tokens: LEGACY_MAX_OUTPUT_TOKENS },
    });

    return { body, cacheKey, legacyCacheKey };
}

function buildEntryUsage(calls) {
    const usage = calls.reduce(
        (totals, { response }) => ({
            input_tokens: totals.input_tokens + response.usage.input_tokens,
            output_tokens: totals.output_tokens + response.usage.output_tokens,
            cached_input_tokens: totals.cached_input_tokens + response.usage.cached_input_tokens,
        }),
        { input_tokens: 0, output_tokens: 0, cached_input_tokens: 0 },
    );
    const priced = calls.every(({ cost }) => cost.cost_usd !== null);
    const costUsd = priced ? calls.reduce((total, { cost }) => total + cost.cost_usd, 0) : null;
    const lastCost = calls.at(-1).cost;

    return {
        ...usage,
        cost_usd: costUsd === null ? null : roundUsd(costUsd),
        cost_basis: COST_BASIS,
        price_per_million_input_usd: lastCost.price_per_million_input_usd,
        price_per_million_output_usd: lastCost.price_per_million_output_usd,
        price_per_million_cached_input_usd: lastCost.price_per_million_cached_input_usd,
    };
}

async function registerCachedTasks({
    files,
    config,
    bookTitle,
    author,
    stageRecord,
    nextPosition,
    onTask,
    checkpoint,
}) {
    for (const file of files) {
        await checkpoint();

        const { body } = splitMarkdownDocument(file.raw);
        const paragraphs = extractCleanableParagraphs(body);
        const batches = chunkParagraphs(paragraphs);
        const sectionTitle = markdownTitleOf(file.frontmatter, body, file.relativePath);
        const parentPosition = nextPosition.value++;
        const parentKey = `markdown/${file.relativePath}`;
        const parent = await beginImportTask({
            stageId: stageRecord.id,
            position: parentPosition,
            title: file.relativePath,
            cacheKey: parentKey,
        });

        onTask();

        for (const [batchIndex, batch] of batches.entries()) {
            await checkpoint();

            const { cacheKey } = buildRequest({
                config,
                bookTitle,
                author,
                sectionTitle,
                paragraphs: batch.map((paragraph) => paragraph.text),
            });
            const title = batchTitle(file.relativePath, batchIndex, batches.length);
            const position = nextPosition.value++;

            await beginImportTask({
                stageId: stageRecord.id,
                position,
                title,
                cacheKey: cacheKey.requestHash,
                parentTaskId: parent.id,
            });
            await finishImportTask({
                stageId: stageRecord.id,
                position,
                title,
                cacheKey: cacheKey.requestHash,
                result: {
                    path: file.relativePath,
                    batch: batchIndex,
                    paragraphs: batch.length,
                    cache_hit: true,
                },
            });
            onTask();
        }

        await finishImportTask({
            stageId: stageRecord.id,
            position: parentPosition,
            title: file.relativePath,
            cacheKey: parentKey,
            result: {
                path: file.relativePath,
                paragraphs: paragraphs.length,
                batches: batches.length,
                cache_hit: true,
            },
        });
    }
}

async function cleanFile({
    file,
    llmConfig,
    bookTitle,
    author,
    maxLineLength,
    importRecord,
    stageRecord,
    cache,
    checkpoint,
    signal,
    stats,
    nextPosition,
    onTask,
}) {
    const { prefix, body } = splitMarkdownDocument(file.raw);
    const paragraphs = extractCleanableParagraphs(body);
    const batches = chunkParagraphs(paragraphs);
    const correctedTexts = paragraphs.map((paragraph) => paragraph.text);
    const sectionTitle = markdownTitleOf(file.frontmatter, body, file.relativePath);
    const parentPosition = nextPosition.value++;
    const parentKey = `markdown/${file.relativePath}`;
    const parent = await beginImportTask({
        stageId: stageRecord.id,
        position: parentPosition,
        title: file.relativePath,
        cacheKey: parentKey,
    });

    onTask();
    stats.files += 1;
    stats.paragraphs += paragraphs.length;
    stats.batches += batches.length;

    let fileEditsApplied = 0;
    let fileEditsRejected = 0;

    for (const [batchIndex, batch] of batches.entries()) {
        await checkpoint();

        const batchTexts = batch.map((paragraph) => paragraph.text);
        const {
            body: requestBody,
            cacheKey,
            legacyCacheKey,
        } = buildRequest({
            config: llmConfig,
            bookTitle,
            author,
            sectionTitle,
            paragraphs: batchTexts,
        });
        const title = batchTitle(file.relativePath, batchIndex, batches.length);
        const position = nextPosition.value++;

        await beginImportTask({
            stageId: stageRecord.id,
            position,
            title,
            cacheKey: cacheKey.requestHash,
            parentTaskId: parent.id,
        });
        onTask();

        let entry = null;
        let cacheHit = false;

        if (await importObjectExists(cacheKey.path)) {
            entry = parseLlmCacheEntry(await readImportObjectText(cacheKey.path), {
                config: llmConfig,
                requestHash: cacheKey.requestHash,
            });
            cacheHit = true;
            stats.llm_cache_hits += 1;
        } else if (legacyCacheKey.path !== cacheKey.path && (await importObjectExists(legacyCacheKey.path))) {
            entry = parseLlmCacheEntry(await readImportObjectText(legacyCacheKey.path), {
                config: llmConfig,
                requestHash: legacyCacheKey.requestHash,
            });
            cacheHit = true;
            stats.llm_cache_hits += 1;
        }

        if (entry === null) {
            if (llmConfig.api_key === "") {
                throw new Error("SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY is not configured");
            }

            const calls = [];
            let response = null;
            let callMaxTokens = requestBody.max_tokens;

            for (let attempt = 0; attempt < 2; attempt += 1) {
                const body = attempt === 0 ? requestBody : { ...requestBody, max_tokens: callMaxTokens };

                response = await sendChatCompletion({
                    config: llmConfig,
                    body,
                    signal,
                });
                const cost = await recordLlmCost({
                    config: llmConfig,
                    usage: response.usage,
                    billingBasis: COST_BASIS,
                    attribution: {
                        userId: importRecord.owner_user_id ?? null,
                        origin: "import",
                        operation: MARKDOWN_CLEAN_OPERATION,
                        importId: importRecord.id,
                        stageId: stageRecord.id,
                    },
                });

                calls.push({ response, cost });
                stats.input_tokens += response.usage.input_tokens;
                stats.output_tokens += response.usage.output_tokens;
                stats.cached_input_tokens += response.usage.cached_input_tokens;
                if (cost.cost_usd === null) {
                    stats.costPriced = false;
                } else {
                    stats.costUsd += cost.cost_usd;
                }

                if (!isTruncatedMarkdownCleanResponse(response)) break;

                if (attempt === 0) {
                    const nextMaxTokens = Math.min(MAX_CLEAN_OUTPUT_TOKENS, callMaxTokens * 2);

                    if (nextMaxTokens <= callMaxTokens) break;

                    callMaxTokens = nextMaxTokens;
                    await checkpoint();
                }
            }

            if (isTruncatedMarkdownCleanResponse(response)) {
                throw truncatedMarkdownCleanError({
                    finishReason: response.finish_reason,
                    outputTokens: response.usage.output_tokens,
                    maxTokens: callMaxTokens,
                });
            }

            const parsedContent = parseMarkdownCleanJson(response.text);
            readCleanEdits(parsedContent);

            entry = {
                provider: llmConfig.provider,
                model: llmConfig.model,
                reasoning_effort: llmConfig.reasoning_effort,
                prompt_version: MARKDOWN_CLEAN_PROMPT_VERSION,
                request_hash: cacheKey.requestHash,
                billing_basis: COST_BASIS,
                finish_reason: response.finish_reason,
                content: parsedContent,
                usage: buildEntryUsage(calls),
            };

            await writeImportObjectText(cacheKey.path, JSON.stringify(entry), {
                contentType: JSON_CONTENT_TYPE,
            });
            await checkpoint();
        }

        const edits = readCleanEdits(entry.content);
        const applied = applyEdits(batchTexts, edits);

        for (const [localIndex, paragraph] of batch.entries()) {
            correctedTexts[paragraph.index] = applied.texts[localIndex];
        }

        fileEditsApplied += applied.applied.length;
        fileEditsRejected += applied.rejected.length;
        stats.edits_applied += applied.applied.length;
        stats.edits_rejected += applied.rejected.length;

        appendReportExamples(
            stats.examples,
            applied.applied.map((edit) => ({
                file: file.relativePath,
                section: sectionTitle,
                before: edit.before,
                after: edit.after,
            })),
        );
        appendReportExamples(
            stats.rejected_examples,
            applied.rejected.map((edit) => ({
                file: file.relativePath,
                section: sectionTitle,
                before: edit.before,
                after: edit.after,
                reason: edit.reason,
            })),
        );

        await finishImportTask({
            stageId: stageRecord.id,
            position,
            title,
            cacheKey: cacheKey.requestHash,
            result: {
                path: file.relativePath,
                batch: batchIndex,
                paragraphs: batch.length,
                cache_hit: cacheHit,
                edits_applied: applied.applied.length,
                edits_rejected: applied.rejected.length,
                tokens: entry.usage ? (entry.usage.input_tokens ?? 0) + (entry.usage.output_tokens ?? 0) : 0,
                cost_usd: cacheHit ? 0 : (entry.usage?.cost_usd ?? null),
            },
        });
        await checkpoint();
    }

    const cleanedRaw = renderCleanedDocument({
        prefix,
        body,
        paragraphs,
        correctedTexts,
        maxLineLength,
    });

    await writeImportObjectText(`${cache.artifactPrefix}markdown/${file.relativePath}`, cleanedRaw, {
        contentType: MARKDOWN_CONTENT_TYPE,
    });
    await checkpoint();

    await finishImportTask({
        stageId: stageRecord.id,
        position: parentPosition,
        title: file.relativePath,
        cacheKey: parentKey,
        result: {
            path: file.relativePath,
            paragraphs: paragraphs.length,
            batches: batches.length,
            edits_applied: fileEditsApplied,
            edits_rejected: fileEditsRejected,
            cache_hit: false,
        },
    });
}

export async function runMarkdownCleanStage({ importRecord, stageRecord, checkpoint, signal }) {
    const metadataStage = await loadSucceededImportStage(importRecord.id, "metadata");
    const markdownStage = await loadSucceededImportStage(importRecord.id, "markdown");
    const config = parseYaml(await readImportObjectText(`${metadataStage.artifact_prefix}config.yaml`));
    const maxLineLength = config?.max_line_length ?? 120;
    const bookTitle = typeof config?.title === "string" ? config.title : "";
    const authors = Array.isArray(config?.bibliography?.authors) ? config.bibliography.authors : [];
    const author = authors.join(", ");
    const llmConfig = resolveLlmConfig();
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "markdown_clean",
        options: {
            markdown_cache_key: markdownStage.cache_key,
            provider: llmConfig.provider,
            model: llmConfig.model,
            reasoning_effort: llmConfig.reasoning_effort,
            prompt_version: MARKDOWN_CLEAN_PROMPT_VERSION,
        },
        codeVersion: MARKDOWN_CLEAN_CODE_VERSION,
    });

    await checkpoint();

    const files = await loadMarkdownFiles(markdownStage.artifact_prefix);
    const existingKeys = new Set(await listImportObjectKeys({ prefix: cache.artifactPrefix }));
    const reportKey = `${cache.artifactPrefix}${REPORT_NAME}`;
    const cleanKeys = files.map((file) => `${cache.artifactPrefix}markdown/${file.relativePath}`);
    const stageCacheHit = existingKeys.has(reportKey) && cleanKeys.every((key) => existingKeys.has(key));
    const nextPosition = { value: 0 };
    let taskCount = 0;
    const onTask = () => {
        taskCount += 1;
    };

    if (stageCacheHit) {
        const report = readReport(parseYaml(await readImportObjectText(reportKey)));

        await registerCachedTasks({
            files,
            config: llmConfig,
            bookTitle,
            author,
            stageRecord,
            nextPosition,
            onTask,
            checkpoint,
        });
        await checkpoint();

        return {
            cacheKey: cache.cacheKey,
            artifactPrefix: cache.artifactPrefix,
            result: reportResult(report, {
                provider: llmConfig.provider,
                model: llmConfig.model,
                reasoningEffort: llmConfig.reasoning_effort,
                cacheHit: true,
                tasks: taskCount,
            }),
        };
    }

    const stats = {
        files: 0,
        paragraphs: 0,
        batches: 0,
        edits_applied: 0,
        edits_rejected: 0,
        llm_cache_hits: 0,
        input_tokens: 0,
        output_tokens: 0,
        cached_input_tokens: 0,
        costPriced: true,
        costUsd: 0,
        examples: [],
        rejected_examples: [],
    };

    for (const file of files) {
        await checkpoint();
        await cleanFile({
            file,
            llmConfig,
            bookTitle,
            author,
            maxLineLength,
            importRecord,
            stageRecord,
            cache,
            checkpoint,
            signal,
            stats,
            nextPosition,
            onTask,
        });
    }

    const report = {
        provider: llmConfig.provider,
        model: llmConfig.model,
        reasoning_effort: llmConfig.reasoning_effort,
        prompt_version: MARKDOWN_CLEAN_PROMPT_VERSION,
        files: stats.files,
        paragraphs: stats.paragraphs,
        batches: stats.batches,
        edits_applied: stats.edits_applied,
        edits_rejected: stats.edits_rejected,
        llm_cache_hits: stats.llm_cache_hits,
        input_tokens: stats.input_tokens,
        output_tokens: stats.output_tokens,
        cached_input_tokens: stats.cached_input_tokens,
        cost_usd: stats.costPriced ? roundUsd(stats.costUsd) : null,
        cost_basis: COST_BASIS,
        examples: stats.examples,
        rejected_examples: stats.rejected_examples,
    };

    await writeImportObjectText(reportKey, dumpYaml(report));
    await checkpoint();

    return {
        cacheKey: cache.cacheKey,
        artifactPrefix: cache.artifactPrefix,
        result: reportResult(report, {
            provider: llmConfig.provider,
            model: llmConfig.model,
            reasoningEffort: llmConfig.reasoning_effort,
            cacheHit: false,
            tasks: taskCount,
        }),
    };
}
