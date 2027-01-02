import {
    buildImportStageCache,
    deleteImportObjects,
    listImportObjectKeys,
    readImportObjectBytes,
    readImportObjectText,
    writeImportObjectBytes,
    writeImportObjectText,
} from "./cache.js";
import { convertImportBook, findImportSource } from "./book-conversion.js";
import { countTocEntries, parseYaml } from "./metadata.js";
import { limitMarkdownFiles } from "./import-limits.js";
import { loadSucceededImportStage } from "./stage-inputs.js";
import { beginImportTask, finishImportTask } from "./tasks.js";
import { fixFileTitles, titleCaseOptions } from "./title-case.js";

const MARKDOWN_CODE_VERSION = "23";
const TOC_NAME = "toc.yaml";
const REPORT_NAME = "report.json";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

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
async function saveMarkdownFiles({ files, cache, stageRecord, checkpoint, reportProgress, writtenKeys }) {
    const taskResults = [];

    for (const [position, file] of files.entries()) {
        const relativePath = safeRelativePath(file.path);
        const key = `${cache.artifactPrefix}markdown/${relativePath}`;
        const cacheHit = writtenKeys.has(key);

        reportProgress({ step: "files", done: position, total: files.length });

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

// Reads the files of an earlier conversion. The report is written last, so it tells that
// the other files are complete.
async function loadArtifacts(artifactPrefix) {
    const keys = await listImportObjectKeys({ prefix: artifactPrefix });

    if (!keys.includes(`${artifactPrefix}${REPORT_NAME}`)) return null;

    const markdownPrefix = `${artifactPrefix}markdown/`;
    const [toc, report] = await Promise.all(
        [TOC_NAME, REPORT_NAME].map((name) =>
            keys.includes(`${artifactPrefix}${name}`) ? readImportObjectText(`${artifactPrefix}${name}`) : null,
        ),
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

async function convertFiles(context) {
    const { importRecord, stageRecord, signal, checkpoint } = context;
    const files = await convertImportBook(context);

    await checkpoint();

    return await fixFileTitles(files, { documentTitle: importRecord.title, importRecord, stageRecord, signal });
}

export async function runMarkdownStage({ importRecord, stageRecord, checkpoint, signal, reportProgress }) {
    const metadataStage = await loadSucceededImportStage(importRecord.id, "metadata");
    const source = findImportSource(importRecord);
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "markdown",
        options: {
            metadata_cache_key: metadataStage.cache_key,
            ...(importRecord.max_documents == null ? {} : { max_documents: importRecord.max_documents }),
            [source.kind]: source.modelOptions(importRecord),
            ...titleCaseOptions(),
        },
        codeVersion: MARKDOWN_CODE_VERSION,
    });

    await checkpoint();

    const { artifactPrefix } = cache;
    const stored = await loadArtifacts(artifactPrefix);
    const converted =
        stored ??
        (await convertFiles({
            // The video source reads the captions that the metadata stage saved.
            bytes: source.kind === "video" ? null : await readImportObjectBytes(importRecord.source_object_key),
            metadataStage,
            importRecord,
            stageRecord,
            checkpoint,
            signal,
            reportProgress,
        }));
    const files = limitMarkdownFiles(converted.markdown, importRecord.max_documents ?? null);

    await checkpoint();

    if (!stored) {
        // An earlier run can leave files of another answer of the model.
        await deleteImportObjects({ prefix: artifactPrefix });
        if (converted.toc !== null) await writeImportObjectText(`${artifactPrefix}${TOC_NAME}`, converted.toc);

        for (const image of converted.images) {
            await writeImportObjectBytes(`${artifactPrefix}markdown/images/${image.name}`, image.bytes);
        }
    }

    const saved = await saveMarkdownFiles({
        files,
        cache,
        stageRecord,
        checkpoint,
        reportProgress,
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
            source_kind: source.kind,
            images: converted.images.length,
            toc_entries: converted.toc === null ? 0 : countTocEntries(parseYaml(converted.toc).toc),
            artifacts: [...(converted.toc === null ? [] : [TOC_NAME]), "markdown/", REPORT_NAME],
            ...saved,
            [source.kind]: source.summarize(JSON.parse(converted.report)),
        },
    };
}
