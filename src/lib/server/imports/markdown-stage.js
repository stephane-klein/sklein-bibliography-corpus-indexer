import {
    buildImportStageCache,
    listImportObjectKeys,
    readImportObjectBytes,
    readImportObjectText,
    writeImportObjectBytes,
    writeImportObjectText,
} from "./cache.js";
import { convertBookToMarkdown } from "./markdown/book.js";
import { readEpubContent } from "./markdown/epub-source.js";
import { readPdfContent } from "./readers/pdf/content.js";
import { dumpYaml, parseYaml } from "./metadata.js";
import { limitMarkdownFiles } from "./import-limits.js";
import { loadImportStage, loadSucceededImportStage } from "./stage-inputs.js";
import { beginImportTask, finishImportTask } from "./tasks.js";

const MARKDOWN_CODE_VERSION = "2";
const TOC_NAME = "toc.yaml";

async function buildMarkdownBook(importRecord, sourceBytes, toc) {
    if (importRecord.source_content_type === "application/epub+zip") {
        return readEpubContent(sourceBytes);
    }

    if (importRecord.source_content_type === "application/pdf") {
        return await readPdfContent({ bytes: sourceBytes, toc });
    }

    throw new Error(`Unsupported source content type for markdown: ${importRecord.source_content_type}`);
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

export async function runMarkdownStage({ importRecord, stageRecord, checkpoint }) {
    const metadataStage = await loadSucceededImportStage(importRecord.id, "metadata");
    const tocReviewStage = await loadImportStage(importRecord.id, "toc_review");
    const configText = await readImportObjectText(`${metadataStage.artifact_prefix}config.yaml`);
    const tocText = await readImportObjectText(`${metadataStage.artifact_prefix}toc.raw.yaml`);
    const config = parseYaml(configText);
    const tocRaw = parseYaml(tocText);

    if (!tocRaw || !Array.isArray(tocRaw.toc)) {
        throw new Error("Metadata toc.raw.yaml has no toc list");
    }

    const tocReviewed = tocReviewStage.state === "succeeded";
    let toc = tocRaw.toc;

    if (tocReviewed) {
        const reviewedDocument = parseYaml(await readImportObjectText(`${tocReviewStage.artifact_prefix}toc.yaml`));

        if (!reviewedDocument || !Array.isArray(reviewedDocument.toc)) {
            throw new Error("TOC review toc.yaml has no toc list");
        }

        toc = reviewedDocument.toc;
    }

    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "markdown",
        options: {
            metadata_cache_key: metadataStage.cache_key,
            toc_review_cache_key: tocReviewed ? tocReviewStage.cache_key : null,
            max_split_depth: config?.max_split_depth ?? null,
            max_line_length: config?.max_line_length ?? 120,
            ...(importRecord.max_documents == null ? {} : { max_documents: importRecord.max_documents }),
        },
        codeVersion: MARKDOWN_CODE_VERSION,
    });

    await checkpoint();

    const existingKeys = new Set(await listImportObjectKeys({ prefix: cache.artifactPrefix }));
    const sourceBytes = await readImportObjectBytes(importRecord.source_object_key);
    const book = await buildMarkdownBook(importRecord, sourceBytes, toc);
    const converted = convertBookToMarkdown({
        book,
        config,
        toc,
        sourceFileName: importRecord.source_file_name,
    });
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

    const taskResults = [];

    for (const [position, file] of files.entries()) {
        const relativePath = safeRelativePath(file.path);
        const key = `${cache.artifactPrefix}markdown/${relativePath}`;
        const cacheHit = existingKeys.has(key);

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
    const result = {
        source_kind: converted.kind,
        markdown_files: files.length,
        images: converted.images.length,
        toc_entries: converted.tocEntries,
        toc_reviewed: tocReviewed,
        cache_hits: cacheHits,
        cache_hit: files.length > 0 && cacheHits === files.length,
        artifacts: [TOC_NAME, "markdown/"],
        tasks: taskResults.length,
    };

    return {
        cacheKey: cache.cacheKey,
        artifactPrefix: cache.artifactPrefix,
        result,
    };
}
