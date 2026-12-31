import assert from "node:assert/strict";
import test from "node:test";

import {
    buildImportConfig,
    buildMetadataResult,
    dumpYaml,
    parseYaml,
    readMetadataFromConfig,
    resolveRootSlugs,
} from "../../src/lib/server/imports/metadata.js";

const metadata = {
    title: "A Book",
    authors: ["Jane Doe"],
    contributors: ["John Roe"],
    publisher: "Editor",
    language: "fr",
    edition_date: "2020-01-02",
    original_published_date: "1999",
    source_kind: "epub",
    isbn: "9780140328721",
};

test("builds the initial config and reads it back", () => {
    const config = buildImportConfig({
        importRecord: { root_nanoid: "aaaaaaaaaa", source_file_name: "book.epub" },
        metadata,
        title: "A Book",
        rootSlug: "aaaaaaaaaa-a-book",
    });
    const parsed = readMetadataFromConfig(parseYaml(dumpYaml(config)), "aaaaaaaaaa");

    assert.equal(config.nanoid, "aaaaaaaaaa");
    assert.equal(config.slug, "aaaaaaaaaa-a-book");
    assert.equal(config.bibliography.source_kind, "epub");
    assert.equal(parsed.title, "A Book");
    assert.equal(parsed.titleSlug, "a-book");
    assert.equal(parsed.rootSlug, "aaaaaaaaaa-a-book");
    assert.deepEqual(parsed.authors, ["Jane Doe"]);
    assert.deepEqual(parsed.contributors, ["John Roe"]);
    assert.equal(parsed.language, "fr");
    assert.equal(parsed.publisher, "Editor");
    assert.equal(parsed.isbn, "9780140328721");
    assert.equal(parsed.original_published_date, "1999");
    assert.equal(parsed.edition_date, "2020-01-02");
});

test("keeps a published root slug when the title changes", () => {
    const kept = resolveRootSlugs({
        rootNanoid: "aaaaaaaaaa",
        title: "A New Title",
        publishedRootSlug: "aaaaaaaaaa-old-title",
    });
    assert.deepEqual(kept, { rootSlug: "aaaaaaaaaa-old-title", titleSlug: "old-title" });

    const fresh = resolveRootSlugs({ rootNanoid: "aaaaaaaaaa", title: "A New Title" });
    assert.deepEqual(fresh, { rootSlug: "aaaaaaaaaa-a-new-title", titleSlug: "a-new-title" });
});

test("builds a metadata result with TOC count and artifacts", () => {
    const toc = [{ title: "One", children: [{ title: "Two" }] }, { title: "Three" }];
    const result = buildMetadataResult({
        ...metadata,
        titleSlug: "a-book",
        rootSlug: "aaaaaaaaaa-a-book",
        toc,
        cacheHit: false,
    });

    assert.equal(result.title, "A Book");
    assert.equal(result.title_slug, "a-book");
    assert.equal(result.root_slug, "aaaaaaaaaa-a-book");
    assert.equal(result.toc_entries, 3);
    assert.equal(result.publisher, "Editor");
    assert.equal(result.isbn, "9780140328721");
    assert.equal(result.openlibrary, null);
    assert.deepEqual(result.artifacts, ["config.yaml", "toc.raw.yaml", "openlibrary.json"]);
    assert.equal(result.cache_hit, false);
});

test("normalizes supported languages and rejects unsupported ones", () => {
    const base = {
        importRecord: { root_nanoid: "aaaaaaaaaa", source_file_name: "book.epub" },
        title: "A Book",
        rootSlug: "aaaaaaaaaa-a-book",
    };
    const french = buildImportConfig({ ...base, metadata: { ...metadata, language: "fr-FR" } });
    const english = buildImportConfig({ ...base, metadata: { ...metadata, language: "en-US" } });
    const missing = buildImportConfig({ ...base, metadata: { ...metadata, language: "" } });

    assert.equal(french.bibliography.language, "fr");
    assert.equal(english.bibliography.language, "en");
    assert.equal(missing.bibliography.language, undefined);
    assert.throws(
        () => buildImportConfig({ ...base, metadata: { ...metadata, language: "nl-NL" } }),
        /Unsupported source language "nl-NL" \(supported: fr, en\)/,
    );
});
