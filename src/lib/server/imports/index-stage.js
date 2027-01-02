import { createHash } from "node:crypto";

import {
    buildImportStageCache,
    copyImportObject,
    deleteImportObjects,
    listImportObjectKeys,
    readImportObjectBytes,
    readImportObjectText,
    writeImportObjectText,
} from "./cache.js";
import { buildImportDocuments, loadMarkdownFiles } from "./book-files.js";
import { validateContentChunkSyncRequest, syncContentChunks } from "#lib/server/content-chunk-sync-request.js";
import { syncContentNodes, validateContentNodeSyncRequest } from "#lib/server/content-node-sync-request.js";
import { hashEmbeddingInputs } from "./embedding-inputs.js";
import { decodeEmbeddingsFile } from "./embeddings-file.js";
import { resolveImportLanguage } from "./language.js";
import { normalizeAuthors, normalizeOriginalPublishedDate } from "./markdown-files.js";
import { parseYaml } from "./metadata.js";
import { publicationFolder } from "./publication-folder.js";
import { SIDECAR_SCHEMA_VERSION } from "./sidecar.js";
import { copyImportSourceToSources } from "./source-copy.js";
import { loadSucceededImportStage } from "./stage-inputs.js";
import { sql } from "#lib/server/pg.js";

const INDEX_CODE_VERSION = "1";
const EXPECTED_DIMENSION = 1024;

function toApiDocument({ node, config, language }) {
    const bibliography = config.bibliography ?? {};
    const file = node.file;
    const folder = publicationFolder({ sourceKind: bibliography.source_kind, slug: config.slug });

    return {
        slug: node.slug,
        nanoid: node.nanoid,
        parent_slug: node.parent_slug,
        depth: node.depth,
        position: node.position,
        title: node.title,
        content: node.content,
        source_url: null,
        source_kind: bibliography.source_kind ?? null,
        language,
        authors: normalizeAuthors(bibliography.authors),
        original_published_date: normalizeOriginalPublishedDate(bibliography.original_published_date),
        markdown_source_file: file ? `${folder}/markdown/${file.relativePath}` : null,
        markdown_source_file_hash: file ? `sha256:${createHash("sha256").update(file.raw).digest("hex")}` : null,
        markdown_source_file_estimate_token_count: file ? Math.ceil(file.body.length / 4) : 0,
        metadata: node.metadata,
    };
}

// The Markdown file of a video holds its metadata, with the authors that the administrator
// confirmed.
function toVideoApiDocument({ node, config, language }) {
    const { frontmatter } = node.file;

    return {
        ...toApiDocument({ node, config, language }),
        source_url: frontmatter.source_url,
        authors: normalizeAuthors(frontmatter.authors),
        video_duration_seconds: frontmatter.video_duration_seconds ?? null,
    };
}

function buildVideoSyncBody({ config, files }) {
    const language = resolveImportLanguage(config.bibliography.language);
    const [{ node }] = buildImportDocuments({ config, files });

    return {
        upsert: [toVideoApiDocument({ node, config, language })],
        prune: { scope_slug: config.slug, keep_slugs: [config.slug] },
        dry_run: false,
    };
}

export function buildNodeSyncBody({ config, files }) {
    if (config.bibliography?.source_kind === "video") return buildVideoSyncBody({ config, files });

    const rootSlug = config.slug;
    const language = resolveImportLanguage(config.bibliography?.language) ?? "en";
    const nodes = buildImportDocuments({ config, files }).map((document) => document.node);
    const rootNodes = [
        {
            slug: rootSlug,
            nanoid: config.nanoid,
            parent_slug: null,
            depth: 0,
            position: 0,
            title: config.title,
            content: "",
            source_url: null,
            source_kind: config.bibliography?.source_kind ?? null,
            language,
            authors: normalizeAuthors(config.bibliography?.authors),
            original_published_date: normalizeOriginalPublishedDate(config.bibliography?.original_published_date),
            markdown_source_file: null,
            markdown_source_file_hash: null,
            markdown_source_file_estimate_token_count: 0,
            metadata: {
                bibliography: config.bibliography ?? {},
                breadcrumb: [config.title],
            },
        },
        ...nodes.map((node) => toApiDocument({ node, config, language })),
    ];

    return {
        upsert: rootNodes,
        prune: {
            scope_slug: rootSlug,
            keep_slugs: rootNodes.map((node) => node.slug),
        },
        dry_run: false,
    };
}

function validateEmbeddingsSidecar({ relativePath, document, binaryBuffer, folder }) {
    if (!document || typeof document !== "object" || Array.isArray(document)) {
        throw new Error(`Embeddings sidecar must be a YAML object: ${relativePath}`);
    }

    const { manifest, chunks } = document;

    if (
        !manifest ||
        manifest.type !== "manifest" ||
        manifest.schema_version !== SIDECAR_SCHEMA_VERSION ||
        !Array.isArray(chunks) ||
        manifest.chunk_count !== chunks.length
    ) {
        throw new Error(`Invalid embeddings sidecar for ${relativePath}`);
    }

    const expectedSource = `${folder}/markdown/${relativePath}`;
    if (manifest.source_file !== expectedSource) {
        throw new Error(`Embeddings sidecar source_file does not match ${relativePath}`);
    }

    if (manifest.dimension !== EXPECTED_DIMENSION) {
        throw new Error(`Embeddings sidecar dimension must be ${EXPECTED_DIMENSION}: ${relativePath}`);
    }

    for (const field of [
        "embedding_provider",
        "embedding_model",
        "embedding_format",
        "embedding_input_format",
        "embedding_input_type",
        "embedding_strategy",
    ]) {
        if (typeof manifest[field] !== "string" || !manifest[field].trim()) {
            throw new Error(`Embeddings sidecar has no ${field}: ${relativePath}`);
        }
    }

    for (const [index, chunk] of chunks.entries()) {
        if (
            !chunk ||
            chunk.chunk_index !== index ||
            typeof chunk.heading_path !== "string" ||
            !chunk.heading_path.trim() ||
            typeof chunk.text !== "string" ||
            !chunk.text.trim() ||
            !Number.isInteger(chunk.content_token_count) ||
            chunk.content_token_count < 0
        ) {
            throw new Error(`Invalid chunk ${index} in embeddings sidecar ${relativePath}`);
        }

        if (chunk.start_seconds !== undefined && (!Number.isInteger(chunk.start_seconds) || chunk.start_seconds < 0)) {
            throw new Error(`Invalid start_seconds in embeddings sidecar ${relativePath}`);
        }

        if (
            chunk.quote_kind !== undefined &&
            chunk.quote_kind !== null &&
            !["exergue", "citation"].includes(chunk.quote_kind)
        ) {
            throw new Error(`Invalid quote_kind in embeddings sidecar ${relativePath}`);
        }

        if (
            chunk.quote_attribution !== undefined &&
            chunk.quote_attribution !== null &&
            (typeof chunk.quote_attribution !== "string" || !chunk.quote_attribution.trim())
        ) {
            throw new Error(`Invalid quote_attribution in embeddings sidecar ${relativePath}`);
        }

        if (chunk.quote_attribution !== undefined && chunk.quote_attribution !== null && chunk.quote_kind == null) {
            throw new Error(`quote_attribution requires quote_kind in embeddings sidecar ${relativePath}`);
        }
    }

    const { header, embeddings } = decodeEmbeddingsFile(binaryBuffer);

    if (
        header.format !== "float32le" ||
        header.format_version !== 2 ||
        header.provider !== manifest.embedding_provider ||
        header.model !== manifest.embedding_model ||
        header.dimension !== manifest.dimension ||
        header.chunk_count !== chunks.length ||
        header.source_content_chunks_hash !== hashEmbeddingInputs(chunks) ||
        header.input_format !== manifest.embedding_input_format ||
        header.input_type !== manifest.embedding_input_type ||
        header.strategy !== manifest.embedding_strategy ||
        embeddings.length !== chunks.length
    ) {
        throw new Error(`Embeddings binary does not match sidecar ${relativePath}`);
    }

    return { manifest, chunks, embeddings };
}

function buildChunkSyncRequest({ document, manifest, chunks, embeddings }) {
    const sourceFileHash = `sha256:${createHash("sha256").update(document.node.file.raw).digest("hex")}`;

    return {
        source_file: manifest.source_file,
        source_file_hash: sourceFileHash,
        embedding_provider: manifest.embedding_provider,
        embedding_model: manifest.embedding_model,
        embedding_dimension: manifest.dimension,
        embedding_strategy: manifest.embedding_strategy,
        embedding_input_format: manifest.embedding_input_format,
        embedding_input_type: manifest.embedding_input_type,
        embedding_file: manifest.embedding_file,
        embedding_format: manifest.embedding_format,
        chunk_count: chunks.length,
        chunks: chunks.map((chunk, index) => ({
            chunk_index: chunk.chunk_index,
            heading_path: chunk.heading_path,
            start_seconds: chunk.start_seconds ?? null,
            quote_kind: chunk.quote_kind ?? null,
            quote_attribution: chunk.quote_attribution ?? null,
            content: chunk.text,
            content_token_count: chunk.content_token_count,
            embedding: Array.from(embeddings[index]),
        })),
        dry_run: false,
    };
}

async function loadEmbeddingRecords({ embeddingsStage, documents, folder }) {
    const prefix = `${embeddingsStage.artifact_prefix}markdown/`;
    const keys = await listImportObjectKeys({ prefix });
    const sidecarKeys = keys.filter((key) => key.endsWith(".md.yaml"));
    const byPath = new Map();

    for (const key of sidecarKeys) {
        const relativePath = key.slice(prefix.length, -".yaml".length);
        const document = parseYaml(await readImportObjectText(key));
        const binaryKey = `${prefix}${relativePath}.embeddings.bin`;
        const binaryBuffer = await readImportObjectBytes(binaryKey);
        byPath.set(relativePath, validateEmbeddingsSidecar({ relativePath, document, binaryBuffer, folder }));
    }

    return documents.map((document) => {
        const record = byPath.get(document.relativePath);

        if (!record) {
            throw new Error(`Missing embeddings for ${document.relativePath}`);
        }

        return {
            document,
            ...record,
            request: validateContentChunkSyncRequest(buildChunkSyncRequest({ document, ...record })).request,
        };
    });
}

async function copyPrefix({ fromPrefix, toPrefix, filter = () => true }) {
    const keys = await listImportObjectKeys({ prefix: fromPrefix });
    let copied = 0;

    for (const fromKey of keys) {
        const relative = fromKey.slice(fromPrefix.length);

        if (!relative || !filter(relative)) continue;

        await copyImportObject(fromKey, `${toPrefix}${relative}`);
        copied += 1;
    }

    return copied;
}

async function publishFiles({ metadataStage, markdownStage, embeddingsStage, folder }) {
    const targetPrefix = `${folder}/`;

    await deleteImportObjects({ prefix: targetPrefix });
    const metadataCount = await copyPrefix({ fromPrefix: metadataStage.artifact_prefix, toPrefix: targetPrefix });
    const markdownCount = await copyPrefix({
        fromPrefix: markdownStage.artifact_prefix,
        toPrefix: targetPrefix,
        filter: (relative) =>
            relative === "toc.yaml" ||
            relative.startsWith("markdown/images/") ||
            (relative.startsWith("markdown/") && relative.endsWith(".md")),
    });
    const embeddingsCount = await copyPrefix({
        fromPrefix: `${embeddingsStage.artifact_prefix}markdown/`,
        toPrefix: `${targetPrefix}markdown/`,
    });

    return {
        prefix: targetPrefix,
        objects: metadataCount + markdownCount + embeddingsCount,
    };
}

async function saveSourceFile(tx, { importRecord, copiedSource, nodeSlug }) {
    const [sourceFile] = await tx`
        INSERT INTO content_node_source_files (
            node_slug,
            object_key,
            file_name,
            content_type,
            byte_size,
            sha256
        )
        VALUES (
            ${nodeSlug},
            ${copiedSource.objectKey},
            ${importRecord.source_file_name},
            ${importRecord.source_content_type},
            ${copiedSource.fileSize},
            ${importRecord.source_sha256}
        )
        ON CONFLICT (node_slug, file_name) DO UPDATE
           SET object_key = EXCLUDED.object_key,
               content_type = EXCLUDED.content_type,
               byte_size = EXCLUDED.byte_size,
               sha256 = EXCLUDED.sha256,
               updated_at = NOW()
        RETURNING id::text AS id, object_key, file_name, content_type, byte_size, sha256
    `;

    return { ...sourceFile, byte_size: Number(sourceFile.byte_size), copied: copiedSource.copied };
}

export async function runIndexStage({ importRecord, checkpoint }) {
    const metadataStage = await loadSucceededImportStage(importRecord.id, "metadata");
    const markdownStage = await loadSucceededImportStage(importRecord.id, "markdown");
    const chunksStage = await loadSucceededImportStage(importRecord.id, "chunks");
    const embeddingsStage = await loadSucceededImportStage(importRecord.id, "embeddings");
    const config = parseYaml(await readImportObjectText(`${metadataStage.artifact_prefix}config.yaml`));
    const folder = publicationFolder({ sourceKind: config.bibliography?.source_kind, slug: config.slug });
    const files = await loadMarkdownFiles(markdownStage.artifact_prefix);
    const documents = buildImportDocuments({ config, files });
    const embeddingRecords = await loadEmbeddingRecords({
        embeddingsStage,
        documents,
        folder,
    });
    const nodeBody = buildNodeSyncBody({ config, files });
    const nodeRequest = validateContentNodeSyncRequest(nodeBody);
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "index",
        options: {
            metadata_cache_key: metadataStage.cache_key,
            markdown_cache_key: markdownStage.cache_key,
            chunks_cache_key: chunksStage.cache_key,
            embeddings_cache_key: embeddingsStage.cache_key,
        },
        codeVersion: INDEX_CODE_VERSION,
    });

    await checkpoint();

    // A video has no uploaded file to offer for download.
    const copiedSource = importRecord.source_url
        ? null
        : await copyImportSourceToSources({ importRecord, rootSlug: config.slug });

    await checkpoint();

    const published = await publishFiles({
        metadataStage,
        markdownStage,
        embeddingsStage,
        folder,
    });

    await checkpoint();

    const synced = await sql.begin(async (tx) => {
        const nodes = await syncContentNodes(tx, {
            ...nodeRequest,
            ownerUserId: importRecord.owner_user_id ?? null,
        });
        const chunkResults = [];

        for (const record of embeddingRecords) {
            chunkResults.push(await syncContentChunks(tx, { request: record.request }));
        }

        const sourceFile =
            copiedSource && (await saveSourceFile(tx, { importRecord, copiedSource, nodeSlug: config.slug }));

        return { nodes, chunkResults, sourceFile };
    });

    await checkpoint();

    const chunkInserted = synced.chunkResults.reduce((total, result) => total + result.inserted, 0);
    const chunkUnchanged = synced.chunkResults.filter((result) => result.unchanged).length;
    const result = {
        root_slug: config.slug,
        root_nanoid: config.nanoid,
        nodes: {
            inserted: synced.nodes.inserted,
            updated: synced.nodes.updated,
            unchanged: synced.nodes.unchanged,
            deleted: synced.nodes.deleted,
        },
        chunks: {
            files: synced.chunkResults.length,
            inserted: chunkInserted,
            unchanged: chunkUnchanged,
            total: synced.chunkResults.reduce((total, entry) => total + entry.chunks, 0),
        },
        published,
        source_file: synced.sourceFile,
        artifacts: [`${folder}/`],
        cache_hit: false,
    };

    await writeImportObjectText(`${cache.artifactPrefix}summary.json`, JSON.stringify(result, null, 2), {
        contentType: "application/json; charset=utf-8",
    });

    return {
        cacheKey: cache.cacheKey,
        artifactPrefix: cache.artifactPrefix,
        result,
    };
}
