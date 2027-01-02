import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";

import {
    buildImportStageCache,
    importObjectExists,
    readImportObjectBytes,
    readImportObjectText,
    writeImportObjectText,
} from "./cache.js";
import { findImportSource } from "./book-conversion.js";
import { resolveImportLanguage } from "./language.js";
import {
    buildImportConfig,
    buildMetadataResult,
    dumpYaml,
    parseYaml,
    readMetadataFromConfig,
    resolveRootSlugs,
} from "./metadata.js";
import {
    lookupOpenLibrary,
    mergeOpenLibraryMetadata,
    parseOpenLibrarySnapshot,
    summarizeOpenLibraryLookup,
} from "./open-library.js";
import { findSlugConflictRootNanoid } from "./slug-conflict.js";
import { fixDocumentTitle, titleCaseOptions } from "./title-case.js";
import { runVideoMetadataStage } from "./youtube/video-metadata-stage.js";

const CONFIG_NAME = "config.yaml";
const OPENLIBRARY_NAME = "openlibrary.json";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";
const METADATA_CODE_VERSION = "8";

async function lookupOpenLibraryForImport({ metadata, signal, importRecord, stageRecord }) {
    try {
        const lookup = await lookupOpenLibrary(metadata, {
            signal,
            attribution: {
                userId: importRecord.owner_user_id ?? null,
                importId: importRecord.id,
                stageId: stageRecord?.id ?? null,
            },
        });

        if (lookup.status === "unavailable") {
            logger.warn({ err: lookup.error, importId: importRecord.id }, "Open Library lookup failed");
        } else if (lookup.status === "ambiguous") {
            logger.info(
                { importId: importRecord.id, candidateCount: lookup.candidates?.length ?? 0 },
                "Open Library match is ambiguous",
            );
        }

        if (lookup.llm?.status === "error") {
            logger.warn({ err: lookup.llm.error, importId: importRecord.id }, "Open Library LLM match failed");
        }

        return lookup;
    } catch (error) {
        logger.warn({ err: error, importId: importRecord.id }, "Open Library lookup failed");

        return {
            status: "unavailable",
            query: {},
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

export async function findPublishedRootSlug(rootNanoid, { db = sql } = {}) {
    const [root] = await db`
        SELECT slug
          FROM hierarchical_content_nodes
         WHERE nanoid = ${rootNanoid}
           AND parent_id IS NULL
           AND derivative_kind IS NULL
         ORDER BY id
         LIMIT 1
    `;

    return root?.slug ?? null;
}

export async function runMetadataStage(context) {
    const publishedRootSlug = await findPublishedRootSlug(context.importRecord.root_nanoid);

    return context.importRecord.source_url
        ? await runVideoMetadataStage({ ...context, publishedRootSlug })
        : await runFileMetadataStage({ ...context, publishedRootSlug });
}

async function runFileMetadataStage({
    importRecord,
    stageRecord,
    checkpoint,
    signal,
    reportProgress,
    publishedRootSlug,
}) {
    const source = findImportSource(importRecord);
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "metadata",
        options: {
            root_nanoid: importRecord.root_nanoid,
            published_root_slug: publishedRootSlug,
            // The model finds the metadata of a PDF. The file gives the metadata of an EPUB.
            ...(source.kind === "pdf" ? { pdf: source.modelOptions() } : {}),
            ...titleCaseOptions(),
        },
        codeVersion: METADATA_CODE_VERSION,
    });
    const configKey = `${cache.artifactPrefix}${CONFIG_NAME}`;
    const openLibraryKey = `${cache.artifactPrefix}${OPENLIBRARY_NAME}`;

    await checkpoint();

    const [configExists, openLibraryExists] = await Promise.all([
        importObjectExists(configKey),
        importObjectExists(openLibraryKey),
    ]);
    let prepared;

    if (configExists && openLibraryExists) {
        const [configText, openLibraryText] = await Promise.all([
            readImportObjectText(configKey),
            readImportObjectText(openLibraryKey),
        ]);
        const config = parseYaml(configText);
        const openLibrary = parseOpenLibrarySnapshot(openLibraryText);

        const parsed = readMetadataFromConfig(config, importRecord.root_nanoid);
        const language = resolveImportLanguage(parsed.language) ?? "";
        const { rootSlug, titleSlug } = resolveRootSlugs({
            rootNanoid: importRecord.root_nanoid,
            title: parsed.title,
            publishedRootSlug,
        });

        prepared = {
            title: parsed.title,
            titleSlug,
            rootSlug,
            cacheHit: true,
            resultBase: {
                ...parsed,
                titleSlug,
                rootSlug,
                language,
                openlibrary: summarizeOpenLibraryLookup(openLibrary),
            },
        };
    } else {
        const sourceBytes = await readImportObjectBytes(importRecord.source_object_key);
        await checkpoint();

        const extracted = await source.readMetadata({
            bytes: sourceBytes,
            importRecord,
            stageRecord,
            checkpoint,
            signal,
            reportProgress,
        });
        await checkpoint();

        const fallbackTitle = importRecord.source_file_name.replace(/\.(epub|pdf)$/i, "");
        const title = await fixDocumentTitle((extracted.title ?? "").trim() || fallbackTitle, {
            importRecord,
            stageRecord,
            signal,
        });
        const openLibrary = await lookupOpenLibraryForImport({
            metadata: {
                title: (extracted.title ?? "").trim(),
                authors: extracted.authors ?? [],
                language: extracted.language ?? "",
                isbn: extracted.isbn ?? "",
            },
            signal,
            importRecord,
            stageRecord,
        });
        const metadata = mergeOpenLibraryMetadata({ ...extracted, title }, openLibrary);
        const { rootSlug, titleSlug } = resolveRootSlugs({
            rootNanoid: importRecord.root_nanoid,
            title,
            publishedRootSlug,
        });
        const config = buildImportConfig({ importRecord, metadata, title, rootSlug });

        await writeImportObjectText(openLibraryKey, JSON.stringify(openLibrary, null, 2), {
            contentType: JSON_CONTENT_TYPE,
        });
        await checkpoint();
        await writeImportObjectText(configKey, dumpYaml(config));
        await checkpoint();

        prepared = {
            title,
            titleSlug,
            rootSlug,
            cacheHit: false,
            resultBase: {
                ...metadata,
                titleSlug,
                rootSlug,
                openlibrary: summarizeOpenLibraryLookup(openLibrary),
            },
        };
    }

    const conflictRootNanoid = await findSlugConflictRootNanoid({
        importId: Number(importRecord.id),
        rootNanoid: importRecord.root_nanoid,
        titleSlug: prepared.titleSlug,
        sourceSha256: importRecord.source_sha256,
    });
    const result = buildMetadataResult({
        ...prepared.resultBase,
        cacheHit: prepared.cacheHit,
        slugConflictRootNanoid: conflictRootNanoid,
    });

    return {
        cacheKey: cache.cacheKey,
        artifactPrefix: cache.artifactPrefix,
        result,
        metadata: {
            title: prepared.title,
            title_slug: prepared.titleSlug,
            root_slug: prepared.rootSlug,
            slug_conflict_root_nanoid: conflictRootNanoid,
        },
    };
}
