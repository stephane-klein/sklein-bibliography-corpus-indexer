import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";

import {
    buildImportStageCache,
    importObjectExists,
    readImportObjectBytes,
    readImportObjectText,
    writeImportObjectText,
} from "./cache.js";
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
import { PDF_CONTENT_TYPE, pdfModelOptions, readImportPdfMetadata } from "./pdf-conversion.js";
import { readEpubBook } from "./readers/epub.js";
import { findSlugConflictRootNanoid } from "./slug-conflict.js";

const CONFIG_NAME = "config.yaml";
const TOC_RAW_NAME = "toc.raw.yaml";
const OPENLIBRARY_NAME = "openlibrary.json";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";
const METADATA_CODE_VERSION = "6";
const READERS = new Map([
    [
        "application/epub+zip",
        ({ bytes, importRecord }) => readEpubBook(bytes, { fileName: importRecord.source_file_name }),
    ],
    // A PDF gets its table of contents in the markdown stage, from the headings of its pages.
    [PDF_CONTENT_TYPE, async (source) => ({ metadata: await readImportPdfMetadata(source), toc: { toc: [] } })],
]);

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

export async function runMetadataStage({ importRecord, stageRecord, checkpoint, signal }) {
    const publishedRootSlug = await findPublishedRootSlug(importRecord.root_nanoid);
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "metadata",
        options: {
            root_nanoid: importRecord.root_nanoid,
            published_root_slug: publishedRootSlug,
            ...(importRecord.source_content_type === PDF_CONTENT_TYPE ? { pdf: pdfModelOptions() } : {}),
        },
        codeVersion: METADATA_CODE_VERSION,
    });
    const configKey = `${cache.artifactPrefix}${CONFIG_NAME}`;
    const tocKey = `${cache.artifactPrefix}${TOC_RAW_NAME}`;
    const openLibraryKey = `${cache.artifactPrefix}${OPENLIBRARY_NAME}`;

    await checkpoint();

    const [configExists, tocExists, openLibraryExists] = await Promise.all([
        importObjectExists(configKey),
        importObjectExists(tocKey),
        importObjectExists(openLibraryKey),
    ]);
    let prepared;

    if (configExists && tocExists && openLibraryExists) {
        const [configText, tocText, openLibraryText] = await Promise.all([
            readImportObjectText(configKey),
            readImportObjectText(tocKey),
            readImportObjectText(openLibraryKey),
        ]);
        const config = parseYaml(configText);
        const tocRaw = parseYaml(tocText);
        const openLibrary = parseOpenLibrarySnapshot(openLibraryText);

        if (!tocRaw || !Array.isArray(tocRaw.toc)) {
            throw new Error("Cached toc.raw.yaml has no toc list");
        }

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
            toc: tocRaw.toc,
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
        const reader = READERS.get(importRecord.source_content_type);

        if (!reader) {
            throw new Error(`Unsupported source content type for metadata: ${importRecord.source_content_type}`);
        }

        const sourceBytes = await readImportObjectBytes(importRecord.source_object_key);
        await checkpoint();

        const book = await reader({ bytes: sourceBytes, importRecord, stageRecord, checkpoint, signal });
        await checkpoint();

        const fallbackTitle = importRecord.source_file_name.replace(/\.(epub|pdf)$/i, "");
        const title = (book.metadata.title ?? "").trim() || fallbackTitle;
        const openLibrary = await lookupOpenLibraryForImport({
            metadata: {
                title: (book.metadata.title ?? "").trim(),
                authors: book.metadata.authors ?? [],
                language: book.metadata.language ?? "",
                isbn: book.metadata.isbn ?? "",
            },
            signal,
            importRecord,
            stageRecord,
        });
        const metadata = mergeOpenLibraryMetadata({ ...book.metadata, title }, openLibrary);
        const { rootSlug, titleSlug } = resolveRootSlugs({
            rootNanoid: importRecord.root_nanoid,
            title,
            publishedRootSlug,
        });
        const config = buildImportConfig({ importRecord, metadata, title, rootSlug });
        const toc = book.toc.toc;
        const tocRaw = { title, toc };

        await writeImportObjectText(openLibraryKey, JSON.stringify(openLibrary, null, 2), {
            contentType: JSON_CONTENT_TYPE,
        });
        await checkpoint();
        await writeImportObjectText(configKey, dumpYaml(config));
        await checkpoint();
        await writeImportObjectText(tocKey, dumpYaml(tocRaw));
        await checkpoint();

        prepared = {
            title,
            titleSlug,
            rootSlug,
            toc,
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
        toc: prepared.toc,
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
