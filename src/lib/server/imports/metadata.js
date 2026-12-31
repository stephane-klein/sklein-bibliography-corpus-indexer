import * as yaml from "js-yaml";

import { resolveImportLanguage } from "./language.js";
import { importTitleSlug } from "./slug.js";

export function dumpYaml(value) {
    return yaml.dump(value, { lineWidth: -1, noRefs: true });
}

export function parseYaml(text) {
    return yaml.load(text);
}

export function countTocEntries(nodes) {
    if (!Array.isArray(nodes)) return 0;

    return nodes.reduce((total, node) => total + 1 + countTocEntries(node.children ?? []), 0);
}

export function buildImportConfig({ importRecord, metadata, title, rootSlug }) {
    const bibliography = {
        authors: metadata.authors ?? [],
        contributors: metadata.contributors ?? [],
    };

    if (metadata.original_published_date) {
        bibliography.original_published_date = metadata.original_published_date;
    }

    if (metadata.edition_date) {
        bibliography.edition_date = metadata.edition_date;
    }

    const language = resolveImportLanguage(metadata.language);

    if (language) {
        bibliography.language = language;
    }

    const publisher = typeof metadata.publisher === "string" ? metadata.publisher.trim() : "";

    if (publisher !== "") {
        bibliography.publisher = publisher;
    }

    const isbn = typeof metadata.isbn === "string" ? metadata.isbn.trim() : "";

    if (isbn !== "") {
        bibliography.isbn = isbn;
    }

    bibliography.source_kind = metadata.source_kind;

    return {
        title,
        max_split_depth: 2,
        nanoid: importRecord.root_nanoid,
        slug: rootSlug,
        bibliography,
        exclude: [],
    };
}

export function buildMetadataResult({
    title,
    authors = [],
    contributors = [],
    language = "",
    publisher = "",
    isbn = "",
    original_published_date = "",
    edition_date = "",
    source_kind,
    titleSlug,
    rootSlug,
    toc,
    cacheHit,
    slugConflictRootNanoid = null,
    openlibrary = null,
}) {
    return {
        title,
        authors,
        contributors,
        language: language || null,
        publisher: publisher || null,
        isbn: isbn || null,
        original_published_date: original_published_date || null,
        edition_date: edition_date || null,
        source_kind,
        title_slug: titleSlug,
        root_slug: rootSlug,
        toc_entries: countTocEntries(toc),
        artifacts: ["config.yaml", "toc.raw.yaml", "openlibrary.json"],
        cache_hit: cacheHit,
        slug_conflict_root_nanoid: slugConflictRootNanoid,
        openlibrary,
    };
}

export function titleSlugFromRootSlug({ rootSlug, rootNanoid, title }) {
    return rootSlug.startsWith(`${rootNanoid}-`) ? rootSlug.slice(rootNanoid.length + 1) : importTitleSlug(title);
}

export function resolveRootSlugs({ rootNanoid, title, publishedRootSlug = null }) {
    const rootSlug = publishedRootSlug ?? `${rootNanoid}-${importTitleSlug(title)}`;

    return {
        rootSlug,
        titleSlug: titleSlugFromRootSlug({ rootSlug, rootNanoid, title }),
    };
}

export function readMetadataFromConfig(config, rootNanoid) {
    const title = typeof config?.title === "string" ? config.title.trim() : "";
    const rootSlug = typeof config?.slug === "string" ? config.slug.trim() : "";

    if (title === "") throw new Error("Cached config.yaml has no title");
    if (rootSlug === "") throw new Error("Cached config.yaml has no slug");

    const titleSlug =
        typeof config?.title_slug === "string" && config.title_slug.trim() !== ""
            ? config.title_slug.trim()
            : titleSlugFromRootSlug({ rootSlug, rootNanoid, title });
    const bibliography = config?.bibliography ?? {};

    return {
        title,
        titleSlug,
        rootSlug,
        authors: Array.isArray(bibliography.authors) ? bibliography.authors : [],
        contributors: Array.isArray(bibliography.contributors) ? bibliography.contributors : [],
        language: typeof bibliography.language === "string" ? bibliography.language : "",
        publisher: typeof bibliography.publisher === "string" ? bibliography.publisher : "",
        isbn: typeof bibliography.isbn === "string" ? bibliography.isbn : "",
        original_published_date:
            typeof bibliography.original_published_date === "string" ? bibliography.original_published_date : "",
        edition_date: typeof bibliography.edition_date === "string" ? bibliography.edition_date : "",
        source_kind: typeof bibliography.source_kind === "string" ? bibliography.source_kind : "epub",
    };
}
