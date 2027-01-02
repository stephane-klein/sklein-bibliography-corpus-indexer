import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
    buildOpenLibraryUserAgent,
    lookupOpenLibrary,
    mergeOpenLibraryMetadata,
    normalizeOpenLibraryAuthor,
    normalizeOpenLibraryDate,
    normalizeOpenLibraryLanguage,
    openLibraryTitleBase,
    summarizeOpenLibraryLookup,
} from "../../src/lib/server/imports/open-library.js";
import { resolveLlmConfig } from "../../src/lib/server/llm.js";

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

function mistralChatResponse(content) {
    return jsonResponse({
        id: "chat-1",
        object: "chat.completion",
        created: 1,
        model: "mistral-5-nano",
        choices: [
            {
                index: 0,
                finish_reason: "stop",
                message: {
                    role: "assistant",
                    content: [{ type: "text", text: content }],
                },
            },
        ],
        usage: {
            prompt_tokens: 320,
            completion_tokens: 24,
            total_tokens: 344,
            prompt_token_details: { cached_tokens: 0 },
        },
    });
}

function messageText(message) {
    return typeof message.content === "string" ? message.content : message.content.map((part) => part.text).join("");
}

const MODEL_PRICE = {
    provider: "mistral",
    model: "mistral-5-nano",
    billing_basis: "list_price",
    price_per_million_input_usd: 0.1,
    price_per_million_output_usd: 0.3,
    price_per_million_cached_input_usd: 0,
};

const getModelPriceImpl = async () => MODEL_PRICE;

const LLM_CONFIG = resolveLlmConfig({
    SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_PROVIDER: "mistral",
    SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_MODEL: "mistral-5-nano",
    SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY: "test-key",
    SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_BASE_URL: "https://mistral.example.test",
});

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

test("normalizes inverted author names and title bases", () => {
    assert.equal(normalizeOpenLibraryAuthor("Stiegler, Bernard"), "bernard stiegler");
    assert.equal(normalizeOpenLibraryAuthor("Bernard Stiegler"), "bernard stiegler");
    assert.equal(openLibraryTitleBase("Etats de choc: Bêtise et savoir au XXIe Siècle"), "Etats de choc");
    assert.equal(openLibraryTitleBase("De la misère symbolique, Tome 1"), "De la misère symbolique");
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

test("uses a normalized MARC language code in the Open Library search", async () => {
    const requests = [];
    const lookup = await lookupOpenLibrary(
        { title: "Du contrat social", authors: ["Jean-Jacques Rousseau"], language: "fre" },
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
    assert.equal(lookup.match.language, "fr");
    assert.match(requests[0], /lang=fr/);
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

test("normalizes an inverted author name in the Open Library query and match", async () => {
    const requests = [];
    const lookup = await lookupOpenLibrary(
        { title: "Du contrat social", authors: ["Rousseau, Jean-Jacques"], language: "fr" },
        {
            fetchImpl: async (url) => {
                const parsed = new URL(url);
                requests.push(parsed);

                if (parsed.pathname === "/search.json") {
                    return jsonResponse(fixture("search-du-contrat-social.json"));
                }

                if (parsed.pathname === "/books/OL14005353M.json") {
                    return jsonResponse(fixture("edition-OL14005353M.json"));
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
        },
    );

    assert.equal(lookup.status, "matched");
    assert.equal(lookup.method, "title_author");
    assert.equal(requests[0].searchParams.get("author"), "Jean-Jacques Rousseau");
});

test("matches a title whose subtitle was omitted from the Open Library result", async () => {
    const requests = [];
    const lookup = await lookupOpenLibrary(
        { title: "Etats de choc: Bêtise et savoir au XXIe Siècle", authors: ["Bernard Stiegler"], language: "fr" },
        {
            fetchImpl: async (url) => {
                const parsed = new URL(url);
                requests.push(parsed);

                if (parsed.pathname === "/search.json") {
                    const title = parsed.searchParams.get("title");

                    if (title === "Etats de choc: Bêtise et savoir au XXIe Siècle") {
                        return jsonResponse({ numFound: 0, num_found: 0, docs: [] });
                    }

                    if (title === "Etats de choc") {
                        return jsonResponse(fixture("search-etats-de-choc.json"));
                    }
                }

                if (parsed.pathname === "/books/OL25309360M.json") {
                    return jsonResponse(fixture("edition-OL25309360M.json"));
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
        },
    );

    assert.equal(lookup.status, "matched");
    assert.equal(lookup.matched_by, "title_author");
    assert.equal(lookup.method, "base_title");
    assert.equal(lookup.match.work_key, "/works/OL16628953W");
    assert.equal(lookup.match.edition_key, "/books/OL25309360M");
    assert.equal(lookup.match.publisher, "Mille et une nuits");
    assert.equal(lookup.match.edition_date, "2012");
    assert.equal(lookup.match.original_published_date, "2012");
    assert.equal(lookup.llm, undefined);
    assert.equal(requests[0].searchParams.get("title"), "Etats de choc: Bêtise et savoir au XXIe Siècle");
    assert.equal(requests[1].searchParams.get("title"), "Etats de choc");

    const merged = mergeOpenLibraryMetadata(
        {
            title: "Etats de choc: Bêtise et savoir au XXIe Siècle",
            authors: ["Bernard Stiegler"],
            publisher: "",
            language: "fr",
            edition_date: "2014-04-04",
            original_published_date: "",
            isbn: "",
        },
        lookup,
    );

    assert.equal(merged.publisher, "");
    assert.equal(merged.edition_date, "2014-04-04");
    assert.equal(merged.original_published_date, "2012");
});

test("returns ambiguous for several volume matches without calling the LLM without attribution", async () => {
    let llmCalled = false;
    const lookup = await lookupOpenLibrary(
        { title: "De la misère symbolique", authors: ["Stiegler, Bernard"], language: "fr" },
        {
            fetchImpl: async (url) => {
                const parsed = new URL(url);

                if (parsed.pathname === "/search.json") {
                    return jsonResponse(fixture("search-misere-symbolique.json"));
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
            llmConfig: LLM_CONFIG,
            getModelPriceImpl,
            llmFetchImpl: async () => {
                llmCalled = true;

                return mistralChatResponse(
                    JSON.stringify({ status: "not_found", candidate_ids: [], reason: "not used" }),
                );
            },
        },
    );

    assert.equal(lookup.status, "ambiguous");
    assert.equal(lookup.matched_by, "title_author");
    assert.equal(lookup.method, "base_title");
    assert.deepEqual(
        lookup.candidates.map((candidate) => candidate.work_key),
        ["/works/OL25691720W", "/works/OL2702716W"],
    );
    assert.equal(lookup.llm, undefined);
    assert.equal(llmCalled, false);
});

test("skips the LLM fallback when no API key is configured", async () => {
    let llmCalled = false;
    const lookup = await lookupOpenLibrary(
        { title: "De la misère symbolique", authors: ["Stiegler, Bernard"], language: "fr" },
        {
            fetchImpl: async (url) => {
                const parsed = new URL(url);

                if (parsed.pathname === "/search.json") {
                    return jsonResponse(fixture("search-misere-symbolique.json"));
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
            llmConfig: resolveLlmConfig({}),
            llmFetchImpl: async () => {
                llmCalled = true;

                return mistralChatResponse(
                    JSON.stringify({ status: "not_found", candidate_ids: [], reason: "not used" }),
                );
            },
            attribution: { userId: null, importId: "42", stageId: "9" },
        },
    );

    assert.equal(lookup.status, "ambiguous");
    assert.equal(lookup.llm, undefined);
    assert.equal(llmCalled, false);
});

test("uses the LLM author-search fallback to select a work and records its cost", async () => {
    const openLibraryRequests = [];
    const llmRequests = [];
    const costs = [];
    const lookup = await lookupOpenLibrary(
        { title: "La misère symbolique", authors: ["Stiegler, Bernard"], language: "fr" },
        {
            fetchImpl: async (url) => {
                const parsed = new URL(url);
                openLibraryRequests.push(parsed);

                if (parsed.pathname === "/search.json") {
                    if (parsed.searchParams.get("title") !== null) {
                        return jsonResponse(fixture("search-misere-symbolique.json"));
                    }

                    if (parsed.searchParams.get("author") === "Bernard Stiegler") {
                        return jsonResponse(fixture("search-author-bernard-stiegler.json"));
                    }
                }

                if (parsed.pathname === "/books/OL18484893M.json") {
                    return jsonResponse(fixture("edition-OL18484893M.json"));
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
            llmConfig: LLM_CONFIG,
            getModelPriceImpl,
            llmFetchImpl: async (url, options) => {
                llmRequests.push({ url, body: JSON.parse(options.body) });

                return mistralChatResponse(
                    JSON.stringify({
                        status: "matched",
                        candidate_ids: ["c1"],
                        reason: "Tome 1 de La misère symbolique.",
                    }),
                );
            },
            recordLlmCostImpl: async (entry) => {
                costs.push(entry);

                return {
                    amountUsd: 0.00042,
                    billingBasis: "list_price",
                    pricePerMillionInputUsd: 0.1,
                    pricePerMillionOutputUsd: 0.3,
                    pricePerMillionCachedInputUsd: 0,
                };
            },
            attribution: { userId: "user-1", importId: "42", stageId: "9" },
        },
    );

    assert.equal(lookup.status, "matched");
    assert.equal(lookup.matched_by, "title_author");
    assert.equal(lookup.method, "llm");
    assert.equal(lookup.match.work_key, "/works/OL2702716W");
    assert.equal(lookup.match.edition_key, "/books/OL18484893M");
    assert.equal(lookup.match.publisher, "Galilée");
    assert.equal(lookup.match.edition_date, "2004");
    assert.equal(lookup.match.original_published_date, "2004");
    assert.equal(lookup.llm.status, "matched");
    assert.deepEqual(lookup.llm.candidate_ids, ["c1"]);
    assert.equal(lookup.llm.cost_usd, 0.00042);
    assert.equal(lookup.llm.input_tokens, 320);
    assert.equal(llmRequests.length, 1);
    assert.equal(llmRequests[0].url, "https://mistral.example.test/v1/chat/completions");
    assert.equal(llmRequests[0].body.model, "mistral-5-nano");
    const promptPayload = JSON.parse(messageText(llmRequests[0].body.messages[1]));
    assert.deepEqual(
        promptPayload.candidates.map((candidate) => candidate.candidate_id),
        ["c1", "c2", "c3"],
    );
    assert.equal(
        promptPayload.candidates.some((candidate) => candidate.title === "States of Shock"),
        false,
    );
    assert.equal(costs.length, 1);
    assert.equal(costs[0].operation, "openlibrary_match");
    assert.equal(costs[0].origin, "import");
    assert.equal(costs[0].importId, "42");
    assert.equal(costs[0].stageId, "9");
    assert.equal(costs[0].userId, "user-1");
    assert.ok(openLibraryRequests.some((url) => url.searchParams.get("author") === "Bernard Stiegler"));

    const merged = mergeOpenLibraryMetadata(
        {
            title: "La misère symbolique",
            authors: ["Stiegler, Bernard"],
            publisher: "",
            language: "fr",
            edition_date: "",
            original_published_date: "",
            isbn: "",
        },
        lookup,
    );

    assert.equal(merged.publisher, "");
    assert.equal(merged.edition_date, "");
    assert.equal(merged.original_published_date, "2004");
});

test("returns ambiguous candidates when the LLM cannot choose between volumes", async () => {
    const costs = [];
    const requests = [];
    const lookup = await lookupOpenLibrary(
        { title: "De la misère symbolique", authors: ["Stiegler, Bernard"], language: "fr" },
        {
            fetchImpl: async (url) => {
                const parsed = new URL(url);
                requests.push(parsed);

                if (parsed.pathname === "/search.json") {
                    if (parsed.searchParams.get("title") !== null) {
                        return jsonResponse(fixture("search-misere-symbolique.json"));
                    }

                    return jsonResponse(fixture("search-author-bernard-stiegler.json"));
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
            llmConfig: LLM_CONFIG,
            getModelPriceImpl,
            llmFetchImpl: async () =>
                mistralChatResponse(
                    JSON.stringify({
                        status: "ambiguous",
                        candidate_ids: ["c1", "c2"],
                        reason: "Le titre local ne précise pas le tome.",
                    }),
                ),
            recordLlmCostImpl: async (entry) => {
                costs.push(entry);

                return {
                    amountUsd: 0.00042,
                    billingBasis: "list_price",
                    pricePerMillionInputUsd: 0.1,
                    pricePerMillionOutputUsd: 0.3,
                    pricePerMillionCachedInputUsd: 0,
                };
            },
            attribution: { userId: null, importId: "42", stageId: "9" },
        },
    );

    assert.equal(lookup.status, "ambiguous");
    assert.equal(lookup.matched_by, "title_author");
    assert.equal(lookup.method, "llm");
    assert.deepEqual(
        lookup.candidates.map((candidate) => candidate.work_key),
        ["/works/OL25691720W", "/works/OL2702716W"],
    );
    assert.equal(lookup.llm.status, "ambiguous");
    assert.deepEqual(lookup.llm.candidate_ids, ["c1", "c2"]);
    assert.equal(costs.length, 1);
    assert.equal(
        requests.some((url) => url.pathname.startsWith("/books/")),
        false,
    );
});

test("rejects a hallucinated LLM candidate and keeps the deterministic candidates", async () => {
    const costs = [];
    const lookup = await lookupOpenLibrary(
        { title: "De la misère symbolique", authors: ["Stiegler, Bernard"], language: "fr" },
        {
            fetchImpl: async (url) => {
                const parsed = new URL(url);

                if (parsed.pathname === "/search.json") {
                    if (parsed.searchParams.get("title") !== null) {
                        return jsonResponse(fixture("search-misere-symbolique.json"));
                    }

                    return jsonResponse(fixture("search-author-bernard-stiegler.json"));
                }

                throw new Error(`Unexpected URL: ${url}`);
            },
            llmConfig: LLM_CONFIG,
            getModelPriceImpl,
            llmFetchImpl: async () =>
                mistralChatResponse(
                    JSON.stringify({
                        status: "matched",
                        candidate_ids: ["c99"],
                        reason: "Invented candidate",
                    }),
                ),
            recordLlmCostImpl: async (entry) => {
                costs.push(entry);

                return {
                    amountUsd: 0.00042,
                    billingBasis: "list_price",
                    pricePerMillionInputUsd: 0.1,
                    pricePerMillionOutputUsd: 0.3,
                    pricePerMillionCachedInputUsd: 0,
                };
            },
            attribution: { userId: null, importId: "42", stageId: "9" },
        },
    );

    assert.equal(lookup.status, "ambiguous");
    assert.equal(lookup.method, "base_title");
    assert.equal(lookup.match, undefined);
    assert.equal(lookup.candidates.length, 2);
    assert.equal(lookup.llm.status, "error");
    assert.match(lookup.llm.error, /unknown candidate/);
    assert.equal(costs.length, 1);
});

test("reads a fenced LLM answer and keeps the import alive when the answer is not JSON", async () => {
    const lookupWith = async (content) => {
        const costs = [];
        const lookup = await lookupOpenLibrary(
            { title: "De la misère symbolique", authors: ["Stiegler, Bernard"], language: "fr" },
            {
                fetchImpl: async (url) =>
                    jsonResponse(
                        fixture(
                            new URL(url).searchParams.get("title") === null
                                ? "search-author-bernard-stiegler.json"
                                : "search-misere-symbolique.json",
                        ),
                    ),
                llmConfig: LLM_CONFIG,
                getModelPriceImpl,
                llmFetchImpl: async () => mistralChatResponse(content),
                recordLlmCostImpl: async (entry) => {
                    costs.push(entry);

                    return { amountUsd: 0.00042 };
                },
                attribution: { userId: null, importId: "42", stageId: "9" },
            },
        );

        return { lookup, costs };
    };
    const answer = JSON.stringify({ status: "ambiguous", candidate_ids: ["c1", "c2"], reason: "Two volumes." });
    const fenced = await lookupWith(`\`\`\`json\n${answer}\n\`\`\``);

    assert.equal(fenced.lookup.method, "llm");
    assert.equal(fenced.lookup.llm.status, "ambiguous");
    assert.deepEqual(fenced.lookup.llm.candidate_ids, ["c1", "c2"]);
    assert.equal(fenced.costs.length, 1);

    const invalid = await lookupWith("I cannot choose.");

    assert.equal(invalid.lookup.status, "ambiguous");
    assert.equal(invalid.lookup.method, "base_title");
    assert.equal(invalid.lookup.llm.status, "error");
    assert.match(invalid.lookup.llm.error, /not a JSON object/);
    assert.equal(invalid.lookup.llm.cost_usd, 0.00042);
    assert.equal(invalid.costs.length, 1);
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
    assert.throws(
        () => mergeOpenLibraryMetadata({ language: "ger" }, { status: "not_found" }),
        /Unsupported source language "ger" \(supported: fr, en\)/,
    );
});

test("normalizes MARC 21 and ISO 639-2 language codes when merging Open Library metadata", () => {
    const fromLocal = mergeOpenLibraryMetadata(
        { authors: [], publisher: "", language: "fre" },
        { status: "not_found" },
    );
    const fromFallback = mergeOpenLibraryMetadata(
        { authors: [], publisher: "", language: "" },
        { status: "matched", match: { language: "fre" } },
    );

    assert.equal(fromLocal.language, "fr");
    assert.equal(fromFallback.language, "fr");
});

test("formats inverted author names when merging Open Library metadata", () => {
    const match = { status: "matched", match: { authors: ["Doe, Jane"] } };
    const fromMatch = mergeOpenLibraryMetadata({ authors: [] }, match);
    const fromLocal = mergeOpenLibraryMetadata({ authors: ["Roe, Jane"] }, match);

    assert.deepEqual(fromMatch.authors, ["Jane Doe"]);
    assert.deepEqual(fromLocal.authors, ["Jane Roe"]);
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
    assert.deepEqual(
        summarizeOpenLibraryLookup({
            status: "ambiguous",
            matched_by: "title_author",
            method: "llm",
            candidates: [{}, {}],
            llm: { status: "ambiguous", reason: "Deux tomes", cost_usd: 0.00042 },
        }),
        {
            status: "ambiguous",
            matched_by: "title_author",
            method: "llm",
            candidate_count: 2,
            llm: { status: "ambiguous", reason: "Deux tomes", cost_usd: 0.00042 },
        },
    );
});
