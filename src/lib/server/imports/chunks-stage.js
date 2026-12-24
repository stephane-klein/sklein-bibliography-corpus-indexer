import { buildImportStageCache, listImportObjectKeys, readImportObjectText, writeImportObjectText } from "./cache.js";
import { buildBookDocuments, loadMarkdownFiles } from "./book-files.js";
import { MAX_CHUNK_TOKENS, SPLITTER, TOKENIZER, chunkMarkdown } from "./chunking.js";
import { parseYaml } from "./metadata.js";
import { selectMarkdownSource } from "./markdown-source.js";
import { contentHashOf, serializeSidecar, SIDECAR_SCHEMA_VERSION } from "./sidecar.js";
import { loadImportStage, loadSucceededImportStage } from "./stage-inputs.js";
import { beginImportTask, finishImportTask } from "./tasks.js";

const CHUNKS_CODE_VERSION = "2";

export function buildChunkDocument(document, { maxChunksPerDocument = null } = {}) {
    const allChunks = chunkMarkdown(document.body, document.rootTitle);
    const chunks =
        Number.isInteger(maxChunksPerDocument) && maxChunksPerDocument > 0
            ? allChunks.slice(0, maxChunksPerDocument)
            : allChunks;
    const manifest = {
        type: "manifest",
        schema_version: SIDECAR_SCHEMA_VERSION,
        source_file: document.sourceFile,
        source_content_hash: contentHashOf(document.rootTitle, document.body),
        tokenizer: TOKENIZER,
        max_chunk_tokens: MAX_CHUNK_TOKENS,
        splitter: SPLITTER,
        chunk_count: chunks.length,
        ...(document.node?.nanoid ? { nanoid: document.node.nanoid } : {}),
    };

    return { manifest, chunks };
}

export async function runChunksStage({ importRecord, stageRecord, checkpoint }) {
    const metadataStage = await loadSucceededImportStage(importRecord.id, "metadata");
    const markdownStage = await loadSucceededImportStage(importRecord.id, "markdown");
    const markdownCleanStage = await loadImportStage(importRecord.id, "markdown_clean");
    const markdownSource = selectMarkdownSource({ markdownStage, markdownCleanStage });
    const markdownCleaned = markdownSource.cleaned;
    const config = parseYaml(await readImportObjectText(`${metadataStage.artifact_prefix}config.yaml`));
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "chunks",
        options: {
            markdown_cache_key: markdownStage.cache_key,
            markdown_clean_cache_key: markdownSource.cacheKey,
            ...(importRecord.max_chunks_per_document == null
                ? {}
                : { max_chunks_per_document: importRecord.max_chunks_per_document }),
        },
        codeVersion: CHUNKS_CODE_VERSION,
    });

    await checkpoint();

    const existingKeys = new Set(await listImportObjectKeys({ prefix: cache.artifactPrefix }));
    const files = await loadMarkdownFiles(markdownSource.prefix);
    const documents = buildBookDocuments({ config, files });
    const taskResults = [];
    let chunkCount = 0;

    for (const [position, document] of documents.entries()) {
        const built = buildChunkDocument(document, {
            maxChunksPerDocument: importRecord.max_chunks_per_document ?? null,
        });
        const key = `${cache.artifactPrefix}markdown/${document.relativePath}.yaml`;
        const cacheHit = existingKeys.has(key);
        const cacheKey = built.manifest.source_content_hash;

        await checkpoint();
        await beginImportTask({
            stageId: stageRecord.id,
            position,
            title: document.relativePath,
            cacheKey,
        });

        if (!cacheHit) {
            await writeImportObjectText(key, serializeSidecar(built));
        }

        const finished = await finishImportTask({
            stageId: stageRecord.id,
            position,
            title: document.relativePath,
            cacheKey,
            result: { path: document.relativePath, chunks: built.chunks.length, cache_hit: cacheHit },
        });

        chunkCount += built.chunks.length;
        taskResults.push({
            path: document.relativePath,
            cache_hit: cacheHit,
            chunks: built.chunks.length,
            task_id: finished.id,
        });
        await checkpoint();
    }

    const cacheHits = taskResults.filter((task) => task.cache_hit).length;
    const result = {
        markdown_files: documents.length,
        sidecars: documents.length,
        chunks: chunkCount,
        tokenizer: TOKENIZER,
        max_chunk_tokens: MAX_CHUNK_TOKENS,
        splitter: SPLITTER,
        markdown_cleaned: markdownCleaned,
        cache_hits: cacheHits,
        cache_hit: documents.length > 0 && cacheHits === documents.length,
        artifacts: ["markdown/"],
        tasks: taskResults.length,
    };

    return {
        cacheKey: cache.cacheKey,
        artifactPrefix: cache.artifactPrefix,
        result,
    };
}
