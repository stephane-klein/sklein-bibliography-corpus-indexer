import {
    buildChatBody,
    buildLlmCacheKey,
    recordLlmCost,
    resolveLlmConfig,
    sendChatCompletion,
} from "#lib/server/llm.js";
import { loadJobBatch } from "#lib/server/jobs/batches.js";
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
import { markdownTitleOf, parseMarkdown } from "./markdown-files.js";
import { dumpYaml, parseYaml } from "./metadata.js";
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

function cachedTaskResult(task, stats) {
    if (!stats) return task.result;

    return {
        ...task.result,
        input_tokens: Number(stats.input_tokens ?? 0),
        output_tokens: Number(stats.output_tokens ?? 0),
        cost_usd: stats.cost_priced === false ? null : Number(stats.cost_usd ?? 0),
    };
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

function fileStatsKey(artifactPrefix, position) {
    return `${artifactPrefix}files/${position}.json`;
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

export function buildFileWorkPlan(file, { llmConfig, bookTitle, author }) {
    const { prefix, body } = splitMarkdownDocument(file.raw);
    const paragraphs = extractCleanableParagraphs(body);
    const batches = chunkParagraphs(paragraphs);
    const sectionTitle = markdownTitleOf(file.frontmatter, body, file.relativePath);
    const batchPlans = batches.map((batch, index) => {
        const { cacheKey, legacyCacheKey } = buildRequest({
            config: llmConfig,
            bookTitle,
            author,
            sectionTitle,
            paragraphs: batch.map((paragraph) => paragraph.text),
        });

        return {
            index,
            batch,
            title: batchTitle(file.relativePath, index, batches.length),
            cacheKey,
            legacyCacheKey,
        };
    });

    return {
        prefix,
        body,
        paragraphs,
        batches: batchPlans,
        sectionTitle,
        parentKey: `markdown/${file.relativePath}`,
    };
}

export function buildMarkdownCleanTaskPlan({ files, llmConfig, bookTitle, author, cached = false }) {
    const tasks = [];
    const filePlans = [];
    let position = 0;

    for (const file of files) {
        const plan = buildFileWorkPlan(file, { llmConfig, bookTitle, author });
        const parentPosition = position++;
        const parentTask = {
            position: parentPosition,
            title: file.relativePath,
            cache_key: plan.parentKey,
            state: cached ? "succeeded" : "pending",
        };

        if (cached) {
            parentTask.result = {
                path: file.relativePath,
                paragraphs: plan.paragraphs.length,
                batches: plan.batches.length,
                cache_hit: true,
            };
        }

        tasks.push(parentTask);

        const batchTaskPositions = [];

        for (const batch of plan.batches) {
            const batchPosition = position++;
            const task = {
                position: batchPosition,
                title: batch.title,
                cache_key: batch.cacheKey.requestHash,
                parent_position: parentPosition,
                state: cached ? "succeeded" : "pending",
            };

            if (cached) {
                task.result = {
                    path: file.relativePath,
                    batch: batch.index,
                    paragraphs: batch.batch.length,
                    cache_hit: true,
                };
            }

            tasks.push(task);
            batchTaskPositions.push(batchPosition);
        }

        filePlans.push({ file, plan, parentTask, batchTaskPositions });
    }

    return { tasks, filePlans, count: position };
}

async function cleanFile({
    file,
    filePlan,
    parentTask,
    batchTasks,
    llmConfig,
    bookTitle,
    author,
    maxLineLength,
    importRecord,
    stageRecord,
    artifactPrefix,
    checkpoint,
    signal,
}) {
    const { prefix, body, paragraphs, batches, sectionTitle } = filePlan;
    const correctedTexts = paragraphs.map((paragraph) => paragraph.text);
    const parent = await beginImportTask({
        stageId: stageRecord.id,
        position: parentTask.position,
        title: parentTask.title,
        cacheKey: parentTask.cache_key,
    });
    const stats = {
        paragraphs: paragraphs.length,
        batches: batches.length,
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

    await checkpoint();

    for (const [batchIndex, batchPlan] of batches.entries()) {
        await checkpoint();

        const batchTask = batchTasks[batchIndex];
        const batchTexts = batchPlan.batch.map((paragraph) => paragraph.text);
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

        if (batchTask.cache_key !== cacheKey.requestHash) {
            throw new Error(`markdown_clean task cache key mismatch for ${file.relativePath} batch ${batchIndex}`);
        }

        await beginImportTask({
            stageId: stageRecord.id,
            position: batchTask.position,
            title: batchTask.title,
            cacheKey: batchTask.cache_key,
            parentTaskId: parent.id,
        });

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
                const requestWithTokens = attempt === 0 ? requestBody : { ...requestBody, max_tokens: callMaxTokens };

                response = await sendChatCompletion({
                    config: llmConfig,
                    body: requestWithTokens,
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

        for (const [localIndex, paragraph] of batchPlan.batch.entries()) {
            correctedTexts[paragraph.index] = applied.texts[localIndex];
        }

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

        const batchUsage = cacheHit ? null : (entry.usage ?? null);
        const batchInputTokens = Number(batchUsage?.input_tokens ?? 0);
        const batchOutputTokens = Number(batchUsage?.output_tokens ?? 0);

        await finishImportTask({
            stageId: stageRecord.id,
            position: batchTask.position,
            title: batchTask.title,
            cacheKey: batchTask.cache_key,
            result: {
                path: file.relativePath,
                batch: batchIndex,
                paragraphs: batchPlan.batch.length,
                cache_hit: cacheHit,
                edits_applied: applied.applied.length,
                edits_rejected: applied.rejected.length,
                tokens: batchInputTokens + batchOutputTokens,
                input_tokens: batchInputTokens,
                output_tokens: batchOutputTokens,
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

    await writeImportObjectText(`${artifactPrefix}markdown/${file.relativePath}`, cleanedRaw, {
        contentType: MARKDOWN_CONTENT_TYPE,
    });

    await writeImportObjectText(
        fileStatsKey(artifactPrefix, parentTask.position),
        JSON.stringify({
            path: file.relativePath,
            paragraphs: stats.paragraphs,
            batches: stats.batches,
            edits_applied: stats.edits_applied,
            edits_rejected: stats.edits_rejected,
            llm_cache_hits: stats.llm_cache_hits,
            input_tokens: stats.input_tokens,
            output_tokens: stats.output_tokens,
            cached_input_tokens: stats.cached_input_tokens,
            cost_priced: stats.costPriced,
            cost_usd: stats.costUsd,
            examples: stats.examples,
            rejected_examples: stats.rejected_examples,
        }),
        { contentType: JSON_CONTENT_TYPE },
    );

    await checkpoint();

    await finishImportTask({
        stageId: stageRecord.id,
        position: parentTask.position,
        title: parentTask.title,
        cacheKey: parentTask.cache_key,
        result: {
            path: file.relativePath,
            paragraphs: paragraphs.length,
            batches: batches.length,
            cache_hit: false,
            input_tokens: stats.input_tokens,
            output_tokens: stats.output_tokens,
            cost_usd: stats.costPriced ? roundUsd(stats.costUsd) : null,
        },
    });

    return {
        path: file.relativePath,
        paragraphs: paragraphs.length,
        batches: batches.length,
        edits_applied: stats.edits_applied,
        edits_rejected: stats.edits_rejected,
    };
}

export async function runMarkdownCleanStage({ importRecord, stageRecord, checkpoint }) {
    const metadataStage = await loadSucceededImportStage(importRecord.id, "metadata");
    const markdownStage = await loadSucceededImportStage(importRecord.id, "markdown");
    const config = parseYaml(await readImportObjectText(`${metadataStage.artifact_prefix}config.yaml`));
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

    if (stageRecord.batch_id) {
        const existingBatch = await loadJobBatch(stageRecord.batch_id);

        if (existingBatch && existingBatch.state === "running") {
            return { deferred: true, batchId: existingBatch.id };
        }
    }

    await checkpoint();

    const files = await loadMarkdownFiles(markdownStage.artifact_prefix);
    const existingKeys = new Set(await listImportObjectKeys({ prefix: cache.artifactPrefix }));
    const reportKey = `${cache.artifactPrefix}${REPORT_NAME}`;
    const cleanKeys = files.map((file) => `${cache.artifactPrefix}markdown/${file.relativePath}`);
    const stageCacheHit = existingKeys.has(reportKey) && cleanKeys.every((key) => existingKeys.has(key));

    if (stageCacheHit) {
        const report = readReport(parseYaml(await readImportObjectText(reportKey)));
        const planned = buildMarkdownCleanTaskPlan({
            files,
            llmConfig,
            bookTitle,
            author,
            cached: true,
        });
        const statsByPosition = new Map(
            await Promise.all(
                planned.filePlans.map(async ({ parentTask }) => {
                    const key = fileStatsKey(cache.artifactPrefix, parentTask.position);

                    return [
                        parentTask.position,
                        existingKeys.has(key) ? JSON.parse(await readImportObjectText(key)) : null,
                    ];
                }),
            ),
        );
        const tasks = planned.tasks.map((task) =>
            task.parent_position === undefined
                ? { ...task, result: cachedTaskResult(task, statsByPosition.get(task.position)) }
                : task,
        );

        await planImportTasks({ stageId: stageRecord.id, tasks });
        await checkpoint();

        return {
            cacheKey: cache.cacheKey,
            artifactPrefix: cache.artifactPrefix,
            result: reportResult(report, {
                provider: llmConfig.provider,
                model: llmConfig.model,
                reasoningEffort: llmConfig.reasoning_effort,
                cacheHit: true,
                tasks: planned.count,
            }),
        };
    }

    const planned = buildMarkdownCleanTaskPlan({
        files,
        llmConfig,
        bookTitle,
        author,
        cached: false,
    });
    const existingTasks = await loadImportTasks(stageRecord.id);
    const existingByPosition = new Map(existingTasks.map((task) => [task.position, task]));

    for (const task of planned.tasks) {
        if (task.parent_position !== undefined) continue;

        const existing = existingByPosition.get(task.position);
        const statsKey = fileStatsKey(cache.artifactPrefix, task.position);

        if (existing?.state === "succeeded" && !existingKeys.has(statsKey)) {
            task.force_pending = true;
        }
    }

    await planImportTasks({ stageId: stageRecord.id, tasks: planned.tasks });
    await checkpoint();

    const plannedTasks = await loadImportTasks(stageRecord.id);
    const taskByPosition = new Map(plannedTasks.map((task) => [task.position, task]));
    const jobs = planned.filePlans
        .filter(({ parentTask }) => taskByPosition.get(parentTask.position)?.state !== "succeeded")
        .map(({ file, parentTask }) => ({
            importId: String(importRecord.id),
            stage: "markdown_clean",
            position: parentTask.position,
            path: file.relativePath,
        }));

    const started = await startImportStageBatch({
        importId: importRecord.id,
        stage: "markdown_clean",
        batchKey: buildImportStageBatchKey({
            importId: importRecord.id,
            stage: "markdown_clean",
            previousBatchId: stageRecord.batch_id,
        }),
        cacheKey: cache.cacheKey,
        artifactPrefix: cache.artifactPrefix,
        jobKind: "import.markdown_clean.file",
        jobQueue: "import",
        jobs,
        finalizeKind: "import.markdown_clean.finalize",
        finalizeQueue: "import",
        finalizePayload: { importId: String(importRecord.id), stage: "markdown_clean" },
        cancelPendingOnFailure: true,
    });

    if (!started.ok) {
        throw new Error(`markdown_clean stage could not start its batch: ${started.reason}`);
    }

    return {
        deferred: true,
        batchId: started.batch.id,
    };
}

export async function runMarkdownCleanFileJob(payload, { job, signal } = {}) {
    const { importId, stage, path, position } = readBatchJobPayload(payload, {
        expectedStage: "markdown_clean",
        requirePath: true,
        requirePosition: true,
    });
    const context = await loadBatchJobContext({ importId, stage, signal });
    const { importRecord, stageRecord, checkpoint } = context;

    if (stageRecord.state !== "running") {
        return { status: "skipped", reason: "stage_not_running", importId, stage };
    }

    const tasks = await loadImportTasks(stageRecord.id);
    const parentTask = tasks.find((task) => task.position === position);

    if (!parentTask) {
        throw new Error(`No markdown_clean task at position ${position}`);
    }

    if (parentTask.state === "succeeded") {
        return { status: "already_succeeded", path, position };
    }

    const batchTasks = tasks
        .filter((task) => task.parent_task_id === parentTask.id)
        .sort((left, right) => left.position - right.position);

    try {
        await checkpoint();

        const metadataStage = await loadSucceededImportStage(importRecord.id, "metadata");
        const markdownStage = await loadSucceededImportStage(importRecord.id, "markdown");
        const config = parseYaml(await readImportObjectText(`${metadataStage.artifact_prefix}config.yaml`));
        const maxLineLength = config?.max_line_length ?? 120;
        const bookTitle = typeof config?.title === "string" ? config.title : "";
        const authors = Array.isArray(config?.bibliography?.authors) ? config.bibliography.authors : [];
        const author = authors.join(", ");
        const llmConfig = resolveLlmConfig();
        const raw = await readImportObjectText(`${markdownStage.artifact_prefix}markdown/${path}`);
        const { frontmatter, body } = parseMarkdown(raw);
        const file = { relativePath: path, raw, frontmatter, body };
        const filePlan = buildFileWorkPlan(file, { llmConfig, bookTitle, author });

        if (batchTasks.length !== filePlan.batches.length) {
            throw new Error(
                `markdown_clean tasks for ${path} have ${batchTasks.length} batches, expected ${filePlan.batches.length}`,
            );
        }

        return await cleanFile({
            file,
            filePlan,
            parentTask,
            batchTasks,
            llmConfig,
            bookTitle,
            author,
            maxLineLength,
            importRecord,
            stageRecord,
            artifactPrefix: stageRecord.artifact_prefix,
            checkpoint,
            signal,
        });
    } catch (error) {
        if (error instanceof ImportCancelledError) {
            return { status: "cancelled", reason: "import_cancelled", importId, stage, path };
        }

        if (error instanceof ImportPauseNowError) {
            await handleBatchChildPauseNow({
                stageId: stageRecord.id,
                positions: [parentTask.position, ...batchTasks.map((task) => task.position)],
                importId,
                stage,
                batchId: job?.batch_id ? String(job.batch_id) : null,
            });

            return { status: "paused", reason: "pause_now_requested", importId, stage, path };
        }

        const message = error instanceof Error ? (error.stack ?? error.message) : String(error);

        await finishImportTask({
            stageId: stageRecord.id,
            position: parentTask.position,
            title: parentTask.title,
            cacheKey: parentTask.cache_key,
            state: "failed",
            result: parentTask.result ?? {},
            error: message,
        });

        throw error;
    }
}

function aggregateFileStats(statsFiles) {
    const totals = {
        paragraphs: 0,
        batches: 0,
        edits_applied: 0,
        edits_rejected: 0,
        llm_cache_hits: 0,
        input_tokens: 0,
        output_tokens: 0,
        cached_input_tokens: 0,
        cost_priced: true,
        cost_usd: 0,
        examples: [],
        rejected_examples: [],
    };

    for (const stats of statsFiles) {
        totals.paragraphs += Number(stats.paragraphs ?? 0);
        totals.batches += Number(stats.batches ?? 0);
        totals.edits_applied += Number(stats.edits_applied ?? 0);
        totals.edits_rejected += Number(stats.edits_rejected ?? 0);
        totals.llm_cache_hits += Number(stats.llm_cache_hits ?? 0);
        totals.input_tokens += Number(stats.input_tokens ?? 0);
        totals.output_tokens += Number(stats.output_tokens ?? 0);
        totals.cached_input_tokens += Number(stats.cached_input_tokens ?? 0);

        if (stats.cost_priced === false) {
            totals.cost_priced = false;
        } else {
            totals.cost_usd += Number(stats.cost_usd ?? 0);
        }

        appendReportExamples(totals.examples, stats.examples ?? []);
        appendReportExamples(totals.rejected_examples, stats.rejected_examples ?? []);
    }

    return totals;
}

export async function runMarkdownCleanFinalizeJob(payload, { job, signal } = {}) {
    const { importId, stage, batchId } = readBatchJobPayload(payload, { expectedStage: "markdown_clean" });

    if (!batchId) {
        throw new Error("markdown_clean finalizer requires payload.batchId");
    }

    const context = await loadBatchJobContext({ importId, stage, signal });
    const { stageRecord, checkpoint } = context;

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
            throw new Error(`markdown_clean batch ${batchId} not found`);
        }

        const failedCount = Number(batch.result?.failed ?? 0);

        if (failedCount > 0) {
            const failedJob = (batch.jobs ?? []).find(
                (entry) =>
                    entry.state === "failed" &&
                    entry.last_error &&
                    entry.last_error !== "cancelled because a batch sibling failed",
            );
            const message = `markdown_clean batch failed: ${failedJob?.last_error ?? batch.error ?? "unknown job failure"}`;

            await failImportStage(importId, stage, new Error(message));

            return { status: "failed", importId, stage, error: message };
        }

        const llmConfig = resolveLlmConfig();
        const tasks = await loadImportTasks(stageRecord.id);
        const parentTasks = tasks
            .filter((task) => task.parent_task_id === null)
            .sort((left, right) => left.position - right.position);

        if (parentTasks.some((task) => task.state !== "succeeded")) {
            throw new Error("markdown_clean finalizer requires every file task to be succeeded");
        }

        const statsFiles = await Promise.all(
            parentTasks.map(async (task) => {
                const raw = await readImportObjectText(fileStatsKey(stageRecord.artifact_prefix, task.position));

                return JSON.parse(raw);
            }),
        );
        const totals = aggregateFileStats(statsFiles);
        const report = {
            provider: llmConfig.provider,
            model: llmConfig.model,
            reasoning_effort: llmConfig.reasoning_effort,
            prompt_version: MARKDOWN_CLEAN_PROMPT_VERSION,
            files: parentTasks.length,
            paragraphs: totals.paragraphs,
            batches: totals.batches,
            edits_applied: totals.edits_applied,
            edits_rejected: totals.edits_rejected,
            llm_cache_hits: totals.llm_cache_hits,
            input_tokens: totals.input_tokens,
            output_tokens: totals.output_tokens,
            cached_input_tokens: totals.cached_input_tokens,
            cost_usd: totals.cost_priced ? roundUsd(totals.cost_usd) : null,
            cost_basis: COST_BASIS,
            examples: totals.examples,
            rejected_examples: totals.rejected_examples,
        };

        await writeImportObjectText(`${stageRecord.artifact_prefix}${REPORT_NAME}`, dumpYaml(report));
        await checkpoint();

        const completed = await completeImportStage({
            importId,
            stage,
            cacheKey: stageRecord.cache_key,
            artifactPrefix: stageRecord.artifact_prefix,
            result: reportResult(report, {
                provider: llmConfig.provider,
                model: llmConfig.model,
                reasoningEffort: llmConfig.reasoning_effort,
                cacheHit: false,
                tasks: tasks.length,
            }),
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
