import {
    buildImportStageCache,
    importObjectExists,
    readImportObjectBytes,
    readImportObjectText,
    writeImportObjectText,
} from "./cache.js";
import { buildImportConfig, buildMetadataResult, dumpYaml, parseYaml, readMetadataFromConfig } from "./metadata.js";
import { readEpubBook } from "./readers/epub.js";
import { readPdfBook } from "./readers/pdf/index.js";
import { importTitleSlug } from "./slug.js";

const CONFIG_NAME = "config.yaml";
const TOC_RAW_NAME = "toc.raw.yaml";
const READERS = new Map([
    ["application/epub+zip", (bytes, { fileName }) => readEpubBook(bytes, { fileName })],
    ["application/pdf", (bytes, { fileName }) => readPdfBook(bytes, { fileName })],
]);

export async function runMetadataStage({ importRecord, checkpoint }) {
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "metadata",
        options: {},
    });
    const configKey = `${cache.artifactPrefix}${CONFIG_NAME}`;
    const tocKey = `${cache.artifactPrefix}${TOC_RAW_NAME}`;

    await checkpoint();

    const [configExists, tocExists] = await Promise.all([importObjectExists(configKey), importObjectExists(tocKey)]);

    if (configExists && tocExists) {
        const [configText, tocText] = await Promise.all([
            readImportObjectText(configKey),
            readImportObjectText(tocKey),
        ]);
        const config = parseYaml(configText);
        const tocRaw = parseYaml(tocText);

        if (!tocRaw || !Array.isArray(tocRaw.toc)) {
            throw new Error("Cached toc.raw.yaml has no toc list");
        }

        const parsed = readMetadataFromConfig(config, importRecord.root_nanoid);
        const result = buildMetadataResult({
            ...parsed,
            toc: tocRaw.toc,
            cacheHit: true,
        });

        return {
            cacheKey: cache.cacheKey,
            artifactPrefix: cache.artifactPrefix,
            result,
            metadata: {
                title: parsed.title,
                title_slug: parsed.titleSlug,
                root_slug: parsed.rootSlug,
            },
        };
    }

    const reader = READERS.get(importRecord.source_content_type);

    if (!reader) {
        throw new Error(`Unsupported source content type for metadata: ${importRecord.source_content_type}`);
    }

    const sourceBytes = await readImportObjectBytes(importRecord.source_object_key);
    await checkpoint();

    const book = await reader(sourceBytes, { fileName: importRecord.source_file_name });
    await checkpoint();

    const fallbackTitle = importRecord.source_file_name.replace(/\.(epub|pdf)$/i, "");
    const title = (book.metadata.title ?? "").trim() || fallbackTitle;
    const titleSlug = importTitleSlug(title);
    const rootSlug = `${importRecord.root_nanoid}-${titleSlug}`;
    const metadata = { ...book.metadata, title };
    const config = buildImportConfig({ importRecord, metadata, title, rootSlug });
    const toc = book.toc.toc;
    const tocRaw = { title, toc };
    const result = buildMetadataResult({
        ...metadata,
        titleSlug,
        rootSlug,
        toc,
        cacheHit: false,
    });

    await writeImportObjectText(configKey, dumpYaml(config));
    await checkpoint();
    await writeImportObjectText(tocKey, dumpYaml(tocRaw));
    await checkpoint();

    return {
        cacheKey: cache.cacheKey,
        artifactPrefix: cache.artifactPrefix,
        result,
        metadata: { title, title_slug: titleSlug, root_slug: rootSlug },
    };
}
