import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
    buildOpenLibraryUserAgent,
    lookupOpenLibrary,
    mergeOpenLibraryMetadata,
    normalizeOpenLibraryDate,
    normalizeOpenLibraryLanguage,
    summarizeOpenLibraryLookup,
} from "../../src/lib/server/imports/open-library.js";

function fixture(name) {
    return JSON.parse(
        readFileSync(fileURLToPath(new URL(`../../fixtures/openlibrary/${name}`, import.meta.url)), "utf8"),
    );
}

function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: { "content-type": "application/json" },
    });
}

test("normalizes Open Library dates to partial ISO dates", () => {
    assert.equal(normalizeOpenLibraryDate("1903"), "1903");
    assert.equal(normalizeOpenLibraryDate("October 1, 1988"), "1988-10-01");
    assert.equal(normalizeOpenLibraryDate("May 1999"), "1999-05");
    assert.equal(normalizeOpenLibraryDate("1 October 1988"), "1988-10-01");
    assert.equal(normalizeOpenLibraryDate("1988-10-01T12:00:00Z"), "1988-10-01");
    assert.equal(normalizeOpenLibraryDate(1970), "1970");
    assert.equal(normalizeOpenLibraryDate("circa 1990"), "");
    assert.equal(normalizeOpenLibraryDate("1988-13-01"), "");
});

test("normalizes Open Library language codes", () => {
    assert.equal(normalizeOpenLibraryLanguage("eng"), "en");
    assert.equal(normalizeOpenLibraryLanguage("/languages/fre"), "fr");
    assert.equal(normalizeOpenLibraryLanguage({ key: "/languages/nld" }), "nl");
    assert.equal(normalizeOpenLibraryLanguage(""), "");
});

test("builds a User-Agent with the configured contact", () => {
    assert.equal(buildOpenLibraryUserAgent({}), "sklein-bibliography-corpus-indexer (contact@stephane-klein.info)");
    assert.equal(
        buildOpenLibraryUserAgent({ SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_OPENLIBRARY_CONTACT: "ops@example.org" }),
        "sklein-bibliography-corpus-indexer (ops@example.org)",
    );
});

test("looks up an ISBN through the edition and search endpoints", async () => {
    const requests = [];
    const lookup = await lookupOpenLibrary(
        { isbn: "978-0-14-032872-1", title: "Fantastic Mr. Fox", authors: ["Roald Dahl"], language: "en" },
        {
            fetchImpl: async (url, options) => {
                requests.push({ url, userAgent: options.headers["user-agent"] });

                if (url.endsWith("/isbn/9780140328721.json")) {
                    return jsonResponse(fixture("isbn-9780140328721.json"));
                }

                if (url.includes("/search.json?")) {
                    return jsonResponse(fixture("search-isbn-9780140328721.json"));
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
            userAgent: "test-agent",
        },
    );

    assert.equal(lookup.status, "matched");
    assert.equal(lookup.matched_by, "isbn");
    assert.deepEqual(lookup.query, { isbn: "9780140328721" });
    assert.equal(lookup.match.work_key, "/works/OL45804W");
    assert.equal(lookup.match.edition_key, "/books/OL7353617M");
    assert.equal(lookup.match.publisher, "Puffin");
    assert.equal(lookup.match.edition_date, "1988-10-01");
    assert.equal(lookup.match.original_published_date, "1970");
    assert.deepEqual(lookup.match.authors, ["Roald Dahl"]);
    assert.equal(lookup.match.language, "en");
    assert.equal(lookup.match.isbn, "9780140328721");
    assert.equal(requests.length, 2);
    assert.match(requests[0].url, /\/isbn\/9780140328721\.json$/);
    assert.match(requests[1].url, /\/search\.json\?/);
    assert.match(requests[1].url, /isbn=9780140328721/);
    assert.equal(requests[0].userAgent, "test-agent");
});

test("looks up an edition by title and author and fetches its edition record", async () => {
    const requests = [];
    const lookup = await lookupOpenLibrary(
        { title: "Du contrat social", authors: ["Jean-Jacques Rousseau"], language: "fr" },
        {
            fetchImpl: async (url) => {
                requests.push(url);

                if (url.includes("/search.json?")) {
                    return jsonResponse(fixture("search-du-contrat-social.json"));
                }

                if (url.endsWith("/books/OL14005353M.json")) {
                    return jsonResponse(fixture("edition-OL14005353M.json"));
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
        },
    );

    assert.equal(lookup.status, "matched");
    assert.equal(lookup.matched_by, "title_author");
    assert.equal(lookup.match.work_key, "/works/OL80609W");
    assert.equal(lookup.match.edition_key, "/books/OL14005353M");
    assert.equal(lookup.match.publisher, "Libraire G. Bellais");
    assert.equal(lookup.match.edition_date, "1903");
    assert.equal(lookup.match.original_published_date, "1762");
    assert.equal(lookup.match.language, "fr");
    assert.equal(lookup.match.isbn, null);
    assert.match(requests[0], /title=Du\+contrat\+social/);
    assert.match(requests[0], /author=Jean-Jacques\+Rousseau/);
    assert.match(requests[0], /lang=fr/);
    assert.match(requests[1], /\/books\/OL14005353M\.json$/);
});

test("falls back to the title and author search when the ISBN is unknown", async () => {
    const lookup = await lookupOpenLibrary(
        { isbn: "9780140328721", title: "Du contrat social", authors: ["Jean-Jacques Rousseau"], language: "fr" },
        {
            fetchImpl: async (url) => {
                if (url.includes("/isbn/")) {
                    return new Response(null, { status: 404 });
                }

                if (url.includes("/search.json?")) {
                    return jsonResponse(fixture("search-du-contrat-social.json"));
                }

                if (url.endsWith("/books/OL14005353M.json")) {
                    return jsonResponse(fixture("edition-OL14005353M.json"));
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
        },
    );

    assert.equal(lookup.status, "matched");
    assert.equal(lookup.matched_by, "title_author");
    assert.equal(lookup.match.edition_key, "/books/OL14005353M");
});

test("rejects a search result with another author or another edition language", async () => {
    const fetchSearch = async () => jsonResponse(fixture("search-du-contrat-social.json"));

    const wrongAuthor = await lookupOpenLibrary(
        { title: "Du contrat social", authors: ["Another Author"], language: "fr" },
        { fetchImpl: fetchSearch },
    );
    const wrongLanguage = await lookupOpenLibrary(
        { title: "Du contrat social", authors: ["Jean-Jacques Rousseau"], language: "en" },
        { fetchImpl: fetchSearch },
    );

    assert.equal(wrongAuthor.status, "not_found");
    assert.equal(wrongLanguage.status, "not_found");
});

test("returns not_found, skipped and unavailable statuses without throwing", async () => {
    const notFound = await lookupOpenLibrary(
        { title: "Unknown Book", authors: ["Nobody"], language: "fr" },
        { fetchImpl: async () => jsonResponse({ numFound: 0, num_found: 0, docs: [] }) },
    );
    const skipped = await lookupOpenLibrary({ title: "", authors: [], language: "" });
    const unavailable = await lookupOpenLibrary(
        { isbn: "9780140328721", title: "Fantastic Mr. Fox", language: "en" },
        {
            fetchImpl: async () => {
                throw new Error("network down");
            },
        },
    );

    assert.equal(notFound.status, "not_found");
    assert.equal(skipped.status, "skipped");
    assert.equal(skipped.reason, "no_isbn_or_title");
    assert.equal(unavailable.status, "unavailable");
    assert.match(unavailable.error, /network down/);
});

test("merges Open Library fields only into missing local metadata", () => {
    const lookup = {
        status: "matched",
        matched_by: "isbn",
        match: {
            work_key: "/works/OL80609W",
            edition_key: "/books/OL14005353M",
            authors: ["Jean-Jacques Rousseau"],
            publisher: "Libraire G. Bellais",
            isbn: "9780140328721",
            edition_date: "1903",
            original_published_date: "1762",
            language: "fr",
        },
    };
    const merged = mergeOpenLibraryMetadata(
        {
            title: "Du contrat social",
            authors: [],
            contributors: [],
            publisher: "",
            language: "nl-NL",
            edition_date: "2001",
            original_published_date: "",
            isbn: "",
        },
        lookup,
    );
    const local = mergeOpenLibraryMetadata(
        {
            authors: ["Local Author"],
            publisher: "Local Publisher",
            language: "en",
            edition_date: "1999",
            original_published_date: "1900",
            isbn: "0140328726",
        },
        lookup,
    );

    assert.deepEqual(merged.authors, ["Jean-Jacques Rousseau"]);
    assert.equal(merged.publisher, "Libraire G. Bellais");
    assert.equal(merged.language, "fr");
    assert.equal(merged.edition_date, "2001");
    assert.equal(merged.original_published_date, "1762");
    assert.equal(merged.isbn, "9780140328721");
    assert.equal(merged.title, "Du contrat social");

    assert.deepEqual(local.authors, ["Local Author"]);
    assert.equal(local.publisher, "Local Publisher");
    assert.equal(local.language, "en");
    assert.equal(local.edition_date, "1999");
    assert.equal(local.original_published_date, "1900");
    assert.equal(local.isbn, "0140328726");

    assert.throws(
        () => mergeOpenLibraryMetadata({ language: "nl-NL" }, { status: "not_found" }),
        /Unsupported source language "nl-NL" \(supported: fr, en\)/,
    );
});

test("merges title and author matches only for work-level fields", () => {
    const lookup = {
        status: "matched",
        matched_by: "title_author",
        match: {
            authors: ["Jean-Jacques Rousseau"],
            publisher: "Libraire G. Bellais",
            isbn: "9780140328721",
            edition_date: "1903",
            original_published_date: "1762",
            language: "fr",
        },
    };
    const merged = mergeOpenLibraryMetadata(
        {
            authors: [],
            publisher: "",
            language: "nl-NL",
            edition_date: "",
            original_published_date: "",
            isbn: "",
        },
        lookup,
    );

    assert.deepEqual(merged.authors, ["Jean-Jacques Rousseau"]);
    assert.equal(merged.publisher, "");
    assert.equal(merged.edition_date, "");
    assert.equal(merged.isbn, "");
    assert.equal(merged.original_published_date, "1762");
    assert.equal(merged.language, "fr");
});

test("summarizes matched, skipped and failed lookups", () => {
    assert.deepEqual(
        summarizeOpenLibraryLookup({
            status: "matched",
            matched_by: "isbn",
            match: { work_key: "/works/OL80609W", edition_key: "/books/OL14005353M" },
        }),
        {
            status: "matched",
            matched_by: "isbn",
            work_key: "/works/OL80609W",
            edition_key: "/books/OL14005353M",
        },
    );
    assert.deepEqual(summarizeOpenLibraryLookup({ status: "skipped", reason: "no_isbn_or_title" }), {
        status: "skipped",
        reason: "no_isbn_or_title",
    });
    assert.deepEqual(summarizeOpenLibraryLookup({ status: "unavailable", error: "boom" }), {
        status: "unavailable",
        error: "boom",
    });
});
