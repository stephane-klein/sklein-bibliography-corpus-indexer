export const OPDS_NAVIGATION_TYPE = "application/atom+xml;profile=opds-catalog;kind=navigation";
export const OPDS_ACQUISITION_TYPE = "application/atom+xml;profile=opds-catalog;kind=acquisition";
export const OPDS_PAGE_SIZE = 50;

const MAX_PAGE = 10_000;
const FEED_AUTHOR = "Sklein Bibliography Corpus";

const FORMAT_LABELS = new Map([
    ["application/epub+zip", "EPUB"],
    ["application/pdf", "PDF"],
]);

export function escapeXml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&apos;");
}

export function toIsoDate(value) {
    const date = value instanceof Date ? value : new Date(value);

    return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

export function formatLabel(contentType) {
    return FORMAT_LABELS.get(contentType) ?? "File";
}

export function parsePage(value) {
    const page = Number(value);

    return Number.isInteger(page) && page > 0 ? Math.min(page, MAX_PAGE) : 1;
}

export function booksPageUrl(origin, page) {
    const url = new URL("/opds/books", origin);

    if (page > 1) {
        url.searchParams.set("page", String(page));
    }

    return url.toString();
}

export function latestUpdate(books) {
    if (books.length === 0) {
        return new Date();
    }

    return books.reduce((latest, book) => {
        const date = book.updated_at instanceof Date ? book.updated_at : new Date(book.updated_at);

        return date > latest ? date : latest;
    }, new Date(0));
}

export function buildFeed({ id, title, updated, selfUrl, startUrl, nextUrl = null, kind, entries = [] }) {
    const type = kind === "navigation" ? OPDS_NAVIGATION_TYPE : OPDS_ACQUISITION_TYPE;
    const lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/">',
        `  <id>${escapeXml(id)}</id>`,
        `  <title>${escapeXml(title)}</title>`,
        `  <updated>${toIsoDate(updated)}</updated>`,
        `  <author><name>${escapeXml(FEED_AUTHOR)}</name></author>`,
        `  <link rel="self" href="${escapeXml(selfUrl)}" type="${escapeXml(type)}"/>`,
        `  <link rel="start" href="${escapeXml(startUrl)}" type="${escapeXml(OPDS_NAVIGATION_TYPE)}"/>`,
    ];

    if (nextUrl) {
        lines.push(`  <link rel="next" href="${escapeXml(nextUrl)}" type="${escapeXml(type)}"/>`);
    }

    for (const entry of entries) {
        lines.push(indent(entry, 2));
    }

    lines.push("</feed>", "");

    return lines.join("\n");
}

export function buildNavigationEntry({ id, title, updated, content = null, href, type = OPDS_ACQUISITION_TYPE }) {
    const lines = [
        "<entry>",
        `  <id>${escapeXml(id)}</id>`,
        `  <title>${escapeXml(title)}</title>`,
        `  <updated>${toIsoDate(updated)}</updated>`,
    ];

    if (content) {
        lines.push(`  <content type="text">${escapeXml(content)}</content>`);
    }

    lines.push(`  <link rel="subsection" href="${escapeXml(href)}" type="${escapeXml(type)}"/>`, "</entry>");

    return lines.join("\n");
}

export function buildBookEntry({ book, origin }) {
    const authors = Array.isArray(book.authors) ? book.authors : [];
    const files = Array.isArray(book.files) ? book.files : [];
    const lines = [
        "<entry>",
        `  <id>urn:sklein-bibliography-corpus:book:${escapeXml(book.nanoid)}</id>`,
        `  <title>${escapeXml(book.title)}</title>`,
        `  <updated>${toIsoDate(book.updated_at)}</updated>`,
        ...authors.map((author) => `  <author><name>${escapeXml(author)}</name></author>`),
    ];

    if (book.language) {
        lines.push(`  <dc:language>${escapeXml(book.language)}</dc:language>`);
    }

    if (book.original_published_date) {
        lines.push(`  <dc:issued>${escapeXml(book.original_published_date)}</dc:issued>`);
    }

    if (files.length > 0) {
        lines.push(
            `  <content type="text">${escapeXml(files.map((file) => formatLabel(file.content_type)).join(", "))}</content>`,
        );
    }

    for (const file of files) {
        lines.push(
            `  <link rel="http://opds-spec.org/acquisition"` +
                ` type="${escapeXml(file.content_type)}"` +
                ` length="${escapeXml(String(file.byte_size))}"` +
                ` title="${escapeXml(formatLabel(file.content_type))}"` +
                ` href="${escapeXml(`${origin}/opds/download/${file.id}`)}"/>`,
        );
    }

    lines.push("</entry>");

    return lines.join("\n");
}

function indent(text, spaces) {
    const prefix = " ".repeat(spaces);

    return text
        .split("\n")
        .map((line) => `${prefix}${line}`)
        .join("\n");
}
