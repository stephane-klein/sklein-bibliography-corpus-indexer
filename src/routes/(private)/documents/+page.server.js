import { recordManualSearch } from "#lib/server/document-stats.js";
import { DOCUMENT_KINDS, listDocumentAuthors, searchDocuments } from "#lib/server/document-search.js";
import {
    DOCUMENTS_PAGE_SIZE_COOKIE,
    DOCUMENTS_PAGE_SIZE_PARAM,
    clampDocumentsPageSize,
} from "#lib/shared/documents-page-size.js";

const MAX_QUERY_LENGTH = 200;
const MAX_FILTER_LENGTH = 200;
const MAX_AUTHORS = 20;
const CONTENT_FILTERS = ["all", "sources", "derivatives"];
const DEFAULT_CONTENT = "sources";
const VERIFICATION_FILTERS = ["all", "verified", "partial", "unverified"];
const DEFAULT_VERIFICATION = "all";

function readParam(value, maxLength) {
    return (value ?? "").replaceAll("\u0000", "").trim().slice(0, maxLength);
}

// An unknown type means no type filter, so a hand written URL cannot reach the
// SQL condition with an unexpected value.
function readKind(searchParams) {
    const kind = readParam(searchParams.get("kind"), MAX_FILTER_LENGTH);

    return DOCUMENT_KINDS.includes(kind) ? kind : "";
}

function readContent(searchParams) {
    const content = readParam(searchParams.get("content"), MAX_FILTER_LENGTH);

    return CONTENT_FILTERS.includes(content) ? content : DEFAULT_CONTENT;
}

function readVerification(searchParams) {
    const verification = readParam(searchParams.get("verification"), MAX_FILTER_LENGTH);

    return VERIFICATION_FILTERS.includes(verification) ? verification : DEFAULT_VERIFICATION;
}

// The URL wins over the cookie: a shared or bookmarked link keeps its page size.
function readPageSize(event) {
    return clampDocumentsPageSize(
        event.url.searchParams.get(DOCUMENTS_PAGE_SIZE_PARAM) ?? event.cookies.get(DOCUMENTS_PAGE_SIZE_COOKIE),
    );
}

// The picker repeats the author parameter once per selected author. Keep the
// values in the order chosen, without duplicates, and cap the list so a hand
// written URL cannot build an arbitrarily large SQL condition.
function readAuthors(searchParams) {
    return [
        ...new Set(
            searchParams
                .getAll("author")
                .map((value) => readParam(value, MAX_FILTER_LENGTH))
                .filter((value) => value.length > 0),
        ),
    ].slice(0, MAX_AUTHORS);
}

// Splits the title filter into comparable words: lower case, elisions removed
// (l'économie → économie), surrounding punctuation dropped. Unlike the content
// query, every word is kept: the title filter requires all of them to match.
function filterWords(value) {
    return value
        .toLowerCase()
        .split(/\s+/)
        .map((word) => word.replace(/^(?:qu|[cdjlmnst])['’]/u, ""))
        .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
        .filter((word) => word.length > 0);
}

export async function load(event) {
    const q = readParam(event.url.searchParams.get("q"), MAX_QUERY_LENGTH);
    const authors = readAuthors(event.url.searchParams);
    const title = readParam(event.url.searchParams.get("title"), MAX_FILTER_LENGTH);
    const kind = readKind(event.url.searchParams);
    const content = readContent(event.url.searchParams);
    const verification = readVerification(event.url.searchParams);
    const semantic = event.url.searchParams.get("semantic") === "1";
    const requestedPage = Number.parseInt(event.url.searchParams.get("page") ?? "1", 10);
    const pageSize = readPageSize(event);

    const startedAt = performance.now();
    const [data, authorOptions] = await Promise.all([
        searchDocuments({
            q,
            authorNames: authors,
            titleWords: filterWords(title),
            semantic,
            kind,
            content,
            verification,
            requestedPage,
            pageSize,
            attribution: {
                userId: event.locals.user?.id ?? null,
                origin: "web_search",
            },
        }),
        listDocumentAuthors(),
    ]);
    const durationMs = Math.round(performance.now() - startedAt);
    const hasMetadataFilter = authors.length > 0 || title.length > 0 || kind.length > 0 || verification !== "all";
    const mode = q
        ? semantic
            ? "semantic"
            : "keywords"
        : hasMetadataFilter || content !== "sources"
          ? "filters"
          : null;

    // Only the form submit counts a search: pagination and page-size fits
    // reuse the same URL without this marker.
    if (event.url.searchParams.get("search") === "1" && data.page === 1 && mode) {
        await recordManualSearch({
            userId: event.locals.user?.id ?? null,
            mode,
            filterAuthors: authors.length > 0,
            filterTitle: title.length > 0,
            filterKind: kind.length > 0,
            contentScope: content,
            resultCount: data.total,
            durationMs,
        });
    }

    return { ...data, authorOptions, q, authors, title, kind, content, verification };
}
