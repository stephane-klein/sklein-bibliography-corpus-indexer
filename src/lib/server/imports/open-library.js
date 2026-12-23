import { findIsbn } from "./isbn.js";
import { resolveImportLanguage, resolveImportLanguageWithFallback } from "./language.js";

export const OPEN_LIBRARY_BASE_URL = "https://openlibrary.org";
export const OPEN_LIBRARY_DEFAULT_CONTACT = "contact@stephane-klein.info";

const USER_AGENT_NAME = "sklein-bibliography-corpus-indexer";
const REQUEST_TIMEOUT_MS = 10_000;
const SEARCH_LIMIT = 5;
const SEARCH_FIELDS = [
    "key",
    "title",
    "author_name",
    "first_publish_year",
    "language",
    "isbn",
    "editions",
    "editions.key",
    "editions.title",
    "editions.publish_date",
    "editions.language",
].join(",");

const MONTH_NAMES = [
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
];
const MONTH_NUMBERS = new Map();

for (const [index, name] of MONTH_NAMES.entries()) {
    const number = String(index + 1).padStart(2, "0");

    MONTH_NUMBERS.set(name, number);
    MONTH_NUMBERS.set(name.slice(0, 3), number);
}
MONTH_NUMBERS.set("sept", "09");

const LANGUAGE_CODES = new Map([
    ["eng", "en"],
    ["en", "en"],
    ["fre", "fr"],
    ["fra", "fr"],
    ["fr", "fr"],
    ["dut", "nl"],
    ["nld", "nl"],
    ["nl", "nl"],
    ["ger", "de"],
    ["deu", "de"],
    ["de", "de"],
    ["spa", "es"],
    ["es", "es"],
    ["ita", "it"],
    ["it", "it"],
    ["por", "pt"],
    ["pt", "pt"],
    ["rus", "ru"],
    ["ru", "ru"],
    ["jpn", "ja"],
    ["ja", "ja"],
    ["chi", "zh"],
    ["zho", "zh"],
    ["zh", "zh"],
]);

function cleanString(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function uniqueStrings(value) {
    const list = Array.isArray(value) ? value.flat(Infinity) : [value];
    const strings = list.map(cleanString).filter((entry) => entry !== "");

    return [...new Set(strings)];
}

function firstString(value) {
    if (Array.isArray(value)) {
        for (const entry of value) {
            const text = firstString(entry);

            if (text !== "") return text;
        }

        return "";
    }

    return cleanString(value);
}

function supportedLanguage(value) {
    try {
        return resolveImportLanguage(value);
    } catch {
        return null;
    }
}

export function buildOpenLibraryUserAgent(env = process.env) {
    const contact =
        cleanString(env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_OPENLIBRARY_CONTACT) || OPEN_LIBRARY_DEFAULT_CONTACT;

    return `${USER_AGENT_NAME} (${contact})`;
}

export function normalizeOpenLibraryText(value) {
    return String(value ?? "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function validDateParts(year, month = null, day = null) {
    const yearNumber = Number(year);
    const monthNumber = month === null ? null : Number(month);
    const dayNumber = day === null ? null : Number(day);

    if (!Number.isInteger(yearNumber) || yearNumber < 1000 || yearNumber > 2999) return false;
    if (monthNumber !== null && (!Number.isInteger(monthNumber) || monthNumber < 1 || monthNumber > 12)) return false;
    if (dayNumber !== null && (!Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > 31)) return false;

    return true;
}

// Normalizes Open Library publication dates to the partial ISO format the
// corpus accepts: YYYY, YYYY-MM or YYYY-MM-DD. Unknown formats return an empty
// string so the import keeps its own metadata.
export function normalizeOpenLibraryDate(value) {
    if (typeof value === "number") {
        return Number.isInteger(value) && value >= 1000 && value <= 2999 ? String(value) : "";
    }

    if (typeof value !== "string") return "";

    const text = value.trim();

    if (text === "") return "";

    let match = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/);
    if (match && validDateParts(match[1], match[2], match[3])) {
        return `${match[1]}-${match[2]}-${match[3]}`;
    }

    match = text.match(/^(\d{4})-(\d{2})$/);
    if (match && validDateParts(match[1], match[2])) {
        return `${match[1]}-${match[2]}`;
    }

    match = text.match(/^(\d{4})$/);
    if (match && validDateParts(match[1])) {
        return match[1];
    }

    match = text.match(/^([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
    const monthFirst = match ? MONTH_NUMBERS.get(match[1].toLowerCase()) : null;
    if (match && monthFirst && validDateParts(match[3], monthFirst, match[2])) {
        return `${match[3]}-${monthFirst}-${String(match[2]).padStart(2, "0")}`;
    }

    match = text.match(/^([A-Za-z]+)\.?\s+(\d{4})$/);
    const monthOnly = match ? MONTH_NUMBERS.get(match[1].toLowerCase()) : null;
    if (match && monthOnly && validDateParts(match[2], monthOnly)) {
        return `${match[2]}-${monthOnly}`;
    }

    match = text.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\.?,?\s+(\d{4})$/);
    const monthAfterDay = match ? MONTH_NUMBERS.get(match[2].toLowerCase()) : null;
    if (match && monthAfterDay && validDateParts(match[3], monthAfterDay, match[1])) {
        return `${match[3]}-${monthAfterDay}-${String(match[1]).padStart(2, "0")}`;
    }

    return "";
}

function languageCode(value) {
    if (value !== null && typeof value === "object") {
        return languageCode(value.key ?? value.code ?? "");
    }

    if (typeof value !== "string") return "";

    const trimmed = value.trim().toLowerCase();

    if (trimmed === "") return "";

    const segment = trimmed.split("/").pop();

    return segment === "languages" ? "" : segment;
}

export function normalizeOpenLibraryLanguage(value) {
    const code = languageCode(value);

    if (code === "") return "";

    return LANGUAGE_CODES.get(code) ?? code;
}

function firstOpenLibraryLanguage(values) {
    const list = Array.isArray(values) ? values : [values];

    for (const value of list) {
        const code = normalizeOpenLibraryLanguage(value);

        if (code !== "") return code;
    }

    return "";
}

function selectOpenLibraryMatch({ docs, numFound, metadata }) {
    const sourceTitle = normalizeOpenLibraryText(metadata?.title);

    if (sourceTitle === "") return null;

    const sourceAuthors = uniqueStrings(metadata?.authors)
        .map(normalizeOpenLibraryText)
        .filter((author) => author !== "");
    const sourceLanguage = supportedLanguage(metadata?.language);

    if (sourceAuthors.length === 0 && numFound !== 1) return null;

    for (const doc of Array.isArray(docs) ? docs : []) {
        if (normalizeOpenLibraryText(doc?.title) !== sourceTitle) continue;

        const candidateAuthors = uniqueStrings(doc?.author_name)
            .map(normalizeOpenLibraryText)
            .filter((author) => author !== "");

        if (sourceAuthors.length > 0 && !sourceAuthors.some((author) => candidateAuthors.includes(author))) {
            continue;
        }

        const editionSummary = doc?.editions?.docs?.[0] ?? null;
        const editionLanguage = firstOpenLibraryLanguage(editionSummary?.language);
        const workLanguages = Array.isArray(doc?.language)
            ? doc.language.map(normalizeOpenLibraryLanguage).filter((code) => code !== "")
            : [];

        if (sourceLanguage !== null) {
            if (editionLanguage !== "" && editionLanguage !== sourceLanguage) continue;
            if (editionLanguage === "" && workLanguages.length > 0 && !workLanguages.includes(sourceLanguage)) continue;
        }

        return { doc, editionSummary };
    }

    return null;
}

function editionUrl(baseUrl, key) {
    if (key.startsWith("/")) return `${baseUrl}${key}.json`;

    return `${baseUrl}/books/${encodeURIComponent(key)}.json`;
}

function buildEditionMatch({ edition, editionSummary, searchDoc }) {
    const publishers = uniqueStrings(edition?.publishers);
    let language = firstOpenLibraryLanguage(edition?.languages ?? editionSummary?.language);

    if (language === "" && Array.isArray(searchDoc?.language) && searchDoc.language.length === 1) {
        language = normalizeOpenLibraryLanguage(searchDoc.language[0]);
    }

    const editionDate = normalizeOpenLibraryDate(
        firstString(edition?.publish_date) || firstString(editionSummary?.publish_date),
    );
    const originalPublishedDate = normalizeOpenLibraryDate(searchDoc?.first_publish_year);
    const isbn = findIsbn([edition?.isbn_13, edition?.isbn_10, searchDoc?.isbn]);

    return {
        work_key: firstString(searchDoc?.key) || firstString(edition?.works?.[0]?.key) || null,
        edition_key: firstString(edition?.key) || firstString(editionSummary?.key) || null,
        title: firstString(edition?.title) || firstString(searchDoc?.title) || null,
        authors: uniqueStrings(searchDoc?.author_name),
        publisher: publishers[0] ?? null,
        publishers,
        isbn: isbn || null,
        edition_date: editionDate || null,
        original_published_date: originalPublishedDate || null,
        language: language || null,
    };
}

async function requestOpenLibraryJson(url, { fetchImpl, signal, userAgent }) {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const response = await fetchImpl(url, {
        headers: {
            accept: "application/json",
            "user-agent": userAgent,
        },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });

    if (response.status === 404) return null;

    if (!response.ok) {
        throw new Error(`Open Library returned HTTP ${response.status} for ${url}`);
    }

    return await response.json();
}

async function searchOpenLibrary({ params, baseUrl, ...request }) {
    const query = new URLSearchParams();

    for (const [key, value] of Object.entries({
        ...params,
        fields: SEARCH_FIELDS,
        limit: String(SEARCH_LIMIT),
    })) {
        if (typeof value === "string" && value !== "") {
            query.set(key, value);
        }
    }

    return await requestOpenLibraryJson(`${baseUrl}/search.json?${query.toString()}`, request);
}

export async function lookupOpenLibrary(metadata, options = {}) {
    const fetchImpl = options.fetchImpl ?? fetch;
    const baseUrl = (options.baseUrl ?? OPEN_LIBRARY_BASE_URL).replace(/\/+$/, "");
    const userAgent = options.userAgent ?? buildOpenLibraryUserAgent();
    const request = { fetchImpl, signal: options.signal, userAgent };
    const isbn = findIsbn(metadata?.isbn ?? "");
    const title = cleanString(metadata?.title);
    const authors = uniqueStrings(metadata?.authors);
    const sourceLanguage = supportedLanguage(metadata?.language);
    const query = {
        ...(isbn ? { isbn } : {}),
        ...(!isbn && title !== "" ? { title } : {}),
        ...(!isbn && authors[0] ? { author: authors[0] } : {}),
    };

    if (isbn === "" && title === "") {
        return { status: "skipped", reason: "no_isbn_or_title", query };
    }

    try {
        if (isbn !== "") {
            const edition = await requestOpenLibraryJson(`${baseUrl}/isbn/${encodeURIComponent(isbn)}.json`, request);

            if (edition) {
                let searchDoc = null;

                try {
                    const search = await searchOpenLibrary({ params: { isbn }, baseUrl, ...request });
                    searchDoc = Array.isArray(search?.docs) ? (search.docs[0] ?? null) : null;
                } catch {
                    searchDoc = null;
                }

                return {
                    status: "matched",
                    matched_by: "isbn",
                    query,
                    match: buildEditionMatch({ edition, searchDoc }),
                };
            }
        }

        if (title === "") {
            return { status: "not_found", query };
        }

        const search = await searchOpenLibrary({
            params: {
                title,
                author: authors[0],
                lang: sourceLanguage ?? "",
            },
            baseUrl,
            ...request,
        });
        const docs = Array.isArray(search?.docs) ? search.docs : [];

        if (docs.length === 0) {
            return { status: "not_found", query };
        }

        const selected = selectOpenLibraryMatch({
            docs,
            numFound: search?.numFound ?? search?.num_found,
            metadata: { title, authors, language: metadata?.language },
        });

        if (!selected) {
            return { status: "not_found", query };
        }

        const editionKey = cleanString(selected.editionSummary?.key);
        let edition = null;

        if (editionKey !== "") {
            try {
                edition = await requestOpenLibraryJson(editionUrl(baseUrl, editionKey), request);
            } catch {
                edition = null;
            }
        }

        return {
            status: "matched",
            matched_by: "title_author",
            query,
            match: buildEditionMatch({
                edition,
                editionSummary: selected.editionSummary,
                searchDoc: selected.doc,
            }),
        };
    } catch (error) {
        return {
            status: "unavailable",
            query,
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

export function mergeOpenLibraryMetadata(metadata, lookup) {
    const match = lookup?.status === "matched" ? (lookup.match ?? null) : null;
    const matchedByIsbn = lookup?.matched_by === "isbn";
    const authors = uniqueStrings(metadata?.authors);
    const publisher = firstString(metadata?.publisher);
    const merged = {
        ...metadata,
        authors: authors.length > 0 ? authors : uniqueStrings(match?.authors),
        publisher: publisher !== "" ? publisher : matchedByIsbn ? (match?.publisher ?? "") : "",
        language: resolveImportLanguageWithFallback(metadata?.language, match?.language ?? null),
    };

    if (!merged.original_published_date && match?.original_published_date) {
        merged.original_published_date = match.original_published_date;
    }

    // Edition-specific fields belong to the selected edition. Only an ISBN
    // lookup identifies the file's edition; a title and author match keeps
    // those fields as suggestions in openlibrary.json.
    if (matchedByIsbn && !merged.edition_date && match?.edition_date) {
        merged.edition_date = match.edition_date;
    }

    if (matchedByIsbn && !merged.isbn && match?.isbn) {
        merged.isbn = match.isbn;
    }

    return merged;
}

export function summarizeOpenLibraryLookup(lookup) {
    if (!lookup || typeof lookup !== "object") return null;

    return {
        status: lookup.status,
        ...(lookup.reason ? { reason: lookup.reason } : {}),
        ...(lookup.matched_by ? { matched_by: lookup.matched_by } : {}),
        ...(lookup.match?.work_key ? { work_key: lookup.match.work_key } : {}),
        ...(lookup.match?.edition_key ? { edition_key: lookup.match.edition_key } : {}),
        ...(lookup.error ? { error: lookup.error } : {}),
    };
}

export function parseOpenLibrarySnapshot(text) {
    let snapshot;

    try {
        snapshot = JSON.parse(text);
    } catch (error) {
        throw new Error(`Cached openlibrary.json is not valid JSON: ${error.message}`, { cause: error });
    }

    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) || typeof snapshot.status !== "string") {
        throw new Error("Cached openlibrary.json is not a snapshot");
    }

    return snapshot;
}
