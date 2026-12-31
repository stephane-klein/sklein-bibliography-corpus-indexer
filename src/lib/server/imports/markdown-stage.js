import { createLlmClient, resolveLlmConfig } from "#lib/server/llm.js";
import { logger } from "#lib/server/logger.js";

import {
    buildImportStageCache,
    deleteImportObjects,
    listImportObjectKeys,
    readImportObjectBytes,
    readImportObjectText,
    writeImportObjectBytes,
    writeImportObjectText,
} from "./cache.js";
import { findRoles } from "./converters/epub/roles.js";
import { createImportLlmCache } from "./llm-cache.js";
import { convertPreparedBook, prepareBookMarkdown } from "./markdown/book.js";
import { readEpubContent } from "./markdown/epub-source.js";
import { countTocEntries, dumpYaml, parseYaml } from "./metadata.js";
import { limitMarkdownFiles } from "./import-limits.js";
import { PDF_CONTENT_TYPE, convertImportPdf, pdfModelOptions, summarizePdfReport } from "./pdf-conversion.js";
import { loadSucceededImportStage } from "./stage-inputs.js";
import { ImportCancelledError, ImportPauseNowError } from "./stage-context.js";
import { beginImportTask, finishImportTask } from "./tasks.js";

const EPUB_CONTENT_TYPE = "application/epub+zip";
const MARKDOWN_CODE_VERSION = "13";
const EPUB_ROLES_PROMPT_VERSION = "epub-roles-v1";
const EPUB_ROLES_OPERATION = "epub_roles";
const TOC_NAME = "toc.yaml";
const REPORT_NAME = "report.json";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

function resolveStructureLlmConfig() {
    try {
        return { config: resolveLlmConfig(), error: null };
    } catch (error) {
        return { config: null, error };
    }
}

async function resolveMarkdownStructure({
    prepared,
    importRecord,
    stageRecord,
    config,
    tocRaw,
    checkpoint,
    signal,
    llmConfig,
    llmConfigError,
}) {
    const candidates = prepared.structureState.candidates;

    if (candidates.length === 0) {
        return {
            roles: new Map(),
            info: { status: "skipped", reason: "no_candidates", prompt_version: EPUB_ROLES_PROMPT_VERSION },
        };
    }

    if (llmConfigError) {
        logger.warn({ err: llmConfigError, importId: importRecord.id }, "Markdown structure LLM configuration failed");

        return {
            roles: new Map(),
            info: {
                status: "skipped",
                reason: "invalid_llm_config",
                prompt_version: EPUB_ROLES_PROMPT_VERSION,
            },
        };
    }

    if (!llmConfig || llmConfig.api_key === "") {
        return {
            roles: new Map(),
            info: {
                status: "skipped",
                reason: "missing_api_key",
                prompt_version: EPUB_ROLES_PROMPT_VERSION,
            },
        };
    }

    try {
        await checkpoint();

        const llm = await createLlmClient({
            config: llmConfig,
            attribution: {
                userId: importRecord.owner_user_id ?? null,
                origin: "import",
                operation: EPUB_ROLES_OPERATION,
                importId: importRecord.id,
                stageId: stageRecord.id,
            },
            signal,
        });
        const report = { unclear_blocks: 0, cost_usd: 0, role_errors: [] };
        const roles = await findRoles(candidates, {
            title: config?.title ?? tocRaw.title ?? "",
            llm,
            cache: createImportLlmCache({ sourceSha256: importRecord.source_sha256 }),
            onProgress: () => {},
            report,
        });

        await checkpoint();

        return {
            roles,
            info: {
                status: "resolved",
                provider: llmConfig.provider,
                model: llmConfig.model,
                reasoning_effort: llmConfig.reasoning_effort,
                prompt_version: EPUB_ROLES_PROMPT_VERSION,
                candidates: candidates.length,
                unclear_blocks: report.unclear_blocks,
                role_errors: report.role_errors,
                cost_usd: Math.round(report.cost_usd * 1e8) / 1e8,
                cost_basis: "list_price",
            },
        };
    } catch (error) {
        if (error instanceof ImportCancelledError || error instanceof ImportPauseNowError) throw error;

        logger.warn({ err: error, importId: importRecord.id }, "Markdown structure LLM fallback failed");

        return {
            roles: new Map(),
            info: {
                status: "error",
                error: error instanceof Error ? error.message : String(error),
                provider: llmConfig.provider,
                model: llmConfig.model,
                reasoning_effort: llmConfig.reasoning_effort,
                prompt_version: EPUB_ROLES_PROMPT_VERSION,
                candidates: candidates.length,
            },
        };
    }
}

function safeRelativePath(path) {
    if (typeof path !== "string" || path === "" || path.startsWith("/") || path.includes("\\")) {
        throw new Error(`Invalid generated Markdown path: ${path}`);
    }

    if (path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) {
        throw new Error(`Invalid generated Markdown path: ${path}`);
    }

    return path;
}

// Writes one task row per Markdown file. writtenKeys holds the files that are already in
// the cache.
async function saveMarkdownFiles({ files, cache, stageRecord, checkpoint, writtenKeys }) {
    const taskResults = [];

    for (const [position, file] of files.entries()) {
        const relativePath = safeRelativePath(file.path);
        const key = `${cache.artifactPrefix}markdown/${relativePath}`;
        const cacheHit = writtenKeys.has(key);

        await checkpoint();
        await beginImportTask({
            stageId: stageRecord.id,
            position,
            title: relativePath,
            cacheKey: key,
        });

        if (!cacheHit) {
            await writeImportObjectBytes(key, file.content, {
                contentType: "text/markdown; charset=utf-8",
            });
        }

        const finished = await finishImportTask({
            stageId: stageRecord.id,
            position,
            title: relativePath,
            cacheKey: key,
            result: { path: relativePath, cache_hit: cacheHit },
        });

        taskResults.push({
            path: relativePath,
            cache_hit: cacheHit,
            task_id: finished.id,
        });
        await checkpoint();
    }

    const cacheHits = taskResults.filter((task) => task.cache_hit).length;

    return {
        markdown_files: files.length,
        cache_hits: cacheHits,
        cache_hit: files.length > 0 && cacheHits === files.length,
        tasks: taskResults.length,
    };
}

async function runEpubMarkdown({ importRecord, stageRecord, checkpoint, signal, metadataStage, config }) {
    const tocText = await readImportObjectText(`${metadataStage.artifact_prefix}toc.raw.yaml`);
    const tocRaw = parseYaml(tocText);

    if (!tocRaw || !Array.isArray(tocRaw.toc)) {
        throw new Error("Metadata toc.raw.yaml has no toc list");
    }

    const toc = tocRaw.toc;
    const { config: llmConfig, error: llmConfigError } = resolveStructureLlmConfig();
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "markdown",
        options: {
            metadata_cache_key: metadataStage.cache_key,
            max_split_depth: config?.max_split_depth ?? null,
            max_line_length: config?.max_line_length ?? 120,
            ...(importRecord.max_documents == null ? {} : { max_documents: importRecord.max_documents }),
            structure: {
                provider: llmConfig?.provider ?? null,
                model: llmConfig?.model ?? null,
                reasoning_effort: llmConfig?.reasoning_effort ?? null,
                prompt_version: EPUB_ROLES_PROMPT_VERSION,
            },
        },
        codeVersion: MARKDOWN_CODE_VERSION,
    });

    await checkpoint();

    const existingKeys = new Set(await listImportObjectKeys({ prefix: cache.artifactPrefix }));
    const sourceBytes = await readImportObjectBytes(importRecord.source_object_key);
    const prepared = prepareBookMarkdown({
        book: readEpubContent(sourceBytes),
        config,
        toc,
        sourceFileName: importRecord.source_file_name,
    });
    const structure = await resolveMarkdownStructure({
        prepared,
        importRecord,
        stageRecord,
        config,
        tocRaw,
        checkpoint,
        signal,
        llmConfig,
        llmConfigError,
    });
    const converted = convertPreparedBook(prepared, { roles: structure.roles });
    const files = limitMarkdownFiles(converted.files, importRecord.max_documents ?? null);

    await checkpoint();

    const tocKey = `${cache.artifactPrefix}${TOC_NAME}`;

    if (!existingKeys.has(tocKey)) {
        await writeImportObjectText(tocKey, dumpYaml({ ...tocRaw, toc }));
    }

    for (const image of converted.images) {
        const key = `${cache.artifactPrefix}markdown/images/${image.name}`;

        if (!existingKeys.has(key)) {
            await writeImportObjectBytes(key, image.bytes);
        }
    }

    await checkpoint();

    const saved = await saveMarkdownFiles({ files, cache, stageRecord, checkpoint, writtenKeys: existingKeys });

    return {
        cacheKey: cache.cacheKey,
        artifactPrefix: cache.artifactPrefix,
        result: {
            source_kind: converted.kind,
            images: converted.images.length,
            toc_entries: converted.tocEntries,
            artifacts: [TOC_NAME, "markdown/"],
            ...saved,
            structure: {
                ...converted.structure,
                llm: structure.info,
            },
        },
    };
}

// Reads the files of an earlier conversion. The report is written last, so it tells that
// the other files are complete.
async function loadPdfArtifacts(artifactPrefix) {
    const keys = await listImportObjectKeys({ prefix: artifactPrefix });

    if (!keys.includes(`${artifactPrefix}${REPORT_NAME}`)) return null;

    const markdownPrefix = `${artifactPrefix}markdown/`;
    const [toc, report] = await Promise.all(
        [TOC_NAME, REPORT_NAME].map((name) => readImportObjectText(`${artifactPrefix}${name}`)),
    );

    return {
        toc,
        report,
        markdown: keys
            .filter((key) => key.startsWith(markdownPrefix) && key.endsWith(".md"))
            .map((key) => ({ path: key.slice(markdownPrefix.length) })),
        images: keys.filter((key) => key.startsWith(`${markdownPrefix}images/`)),
        writtenKeys: new Set(keys),
    };
}

async function runPdfMarkdown({ importRecord, stageRecord, checkpoint, signal, metadataStage }) {
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "markdown",
        options: {
            metadata_cache_key: metadataStage.cache_key,
            ...(importRecord.max_documents == null ? {} : { max_documents: importRecord.max_documents }),
            pdf: pdfModelOptions(),
        },
        codeVersion: MARKDOWN_CODE_VERSION,
    });

    await checkpoint();

    const { artifactPrefix } = cache;
    const stored = await loadPdfArtifacts(artifactPrefix);
    const converted =
        stored ??
        (await convertImportPdf({
            bytes: await readImportObjectBytes(importRecord.source_object_key),
            importRecord,
            stageRecord,
            checkpoint,
            signal,
        }));
    const files = limitMarkdownFiles(converted.markdown, importRecord.max_documents ?? null);

    await checkpoint();

    if (!stored) {
        // An earlier run can leave files of another reading of the pages.
        await deleteImportObjects({ prefix: artifactPrefix });
        await writeImportObjectText(`${artifactPrefix}${TOC_NAME}`, converted.toc);

        for (const image of converted.images) {
            await writeImportObjectBytes(`${artifactPrefix}markdown/images/${image.name}`, image.bytes, {
                contentType: "image/png",
            });
        }
    }

    const saved = await saveMarkdownFiles({
        files,
        cache,
        stageRecord,
        checkpoint,
        writtenKeys: stored?.writtenKeys ?? new Set(),
    });

    if (!stored) {
        await writeImportObjectText(`${artifactPrefix}${REPORT_NAME}`, converted.report, {
            contentType: JSON_CONTENT_TYPE,
        });
    }

    return {
        cacheKey: cache.cacheKey,
        artifactPrefix,
        result: {
            source_kind: "pdf",
            images: converted.images.length,
            toc_entries: countTocEntries(parseYaml(converted.toc).toc),
            artifacts: [TOC_NAME, "markdown/", REPORT_NAME],
            ...saved,
            pdf: summarizePdfReport(JSON.parse(converted.report)),
        },
    };
}

export async function runMarkdownStage(context) {
    const { importRecord } = context;
    const metadataStage = await loadSucceededImportStage(importRecord.id, "metadata");

    if (importRecord.source_content_type === PDF_CONTENT_TYPE) {
        return await runPdfMarkdown({ ...context, metadataStage });
    }

    if (importRecord.source_content_type !== EPUB_CONTENT_TYPE) {
        throw new Error(`Unsupported source content type for markdown: ${importRecord.source_content_type}`);
    }

    const config = parseYaml(await readImportObjectText(`${metadataStage.artifact_prefix}config.yaml`));

    return await runEpubMarkdown({ ...context, metadataStage, config });
}
