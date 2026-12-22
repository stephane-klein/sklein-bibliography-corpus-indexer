import { buildImportStageCache, listImportObjectKeys, readImportObjectText, writeImportObjectText } from "./cache.js";
import { buildBookDocuments, loadMarkdownFiles } from "./book-files.js";
import { MAX_CHUNK_TOKENS, SPLITTER, TOKENIZER, chunkMarkdown } from "./chunking.js";
import { parseYaml } from "./metadata.js";
import { contentHashOf, serializeSidecar, SIDECAR_SCHEMA_VERSION } from "./sidecar.js";
import { loadSucceededImportStage } from "./stage-inputs.js";
import { beginImportTask, finishImportTask } from "./tasks.js";

const CHUNKS_CODE_VERSION = "1";

export function buildChunkDocument(document) {
    const chunks = chunkMarkdown(document.body, document.rootTitle);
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
    const config = parseYaml(await readImportObjectText(`${metadataStage.artifact_prefix}config.yaml`));
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "chunks",
        options: { markdown_cache_key: markdownStage.cache_key },
        codeVersion: CHUNKS_CODE_VERSION,
    });

    await checkpoint();

    const existingKeys = new Set(await listImportObjectKeys({ prefix: cache.artifactPrefix }));
    const files = await loadMarkdownFiles(markdownStage.artifact_prefix);
    const documents = buildBookDocuments({ config, files });
    const taskResults = [];
    let chunkCount = 0;

    for (const [position, document] of documents.entries()) {
        const built = buildChunkDocument(document);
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
