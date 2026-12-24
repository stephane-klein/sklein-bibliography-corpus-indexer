import { basename, extname } from "node:path";
import { getDocumentProxy, getMeta } from "unpdf";
import { formatAuthorName } from "../../author-name.js";
import { findIsbn } from "../../isbn.js";
import { annotateToc } from "../toc.js";
import { extractTypographyToc } from "./headings.js";
import { createArtifactFilter, extractPageLines, measureBodySize } from "./lines.js";
import { outlineToToc, readPdfOutline } from "./toc.js";

const PAGE_CONCURRENCY = 8;

const firstValue = (value) => {
    if (Array.isArray(value)) return firstValue(value[0]);
    if (value === undefined || value === null) return "";

    return String(value).replace(/\s+/g, " ").trim();
};

const allValues = (value) => {
    if (Array.isArray(value)) return value.flatMap(allValues);
    if (value === undefined || value === null) return [];

    const text = firstValue(value);

    return text === "" ? [] : [text];
};

const cleanPdfTitle = (fileName) => {
    const name = basename(String(fileName ?? ""), extname(String(fileName ?? "")));

    return (
        name
            .replace(/\{[^}]*\}/g, " ")
            .replace(/\[[^\]]*\]/g, " ")
            .replace(/\([^)]*\)/g, " ")
            .replace(/[-–—]\s*libgen\.li.*$/i, " ")
            .replace(/[\s._-]*libgen\.li.*$/i, " ")
            .replace(/\s+/g, " ")
            .replace(/^[\s._-]+|[\s._-]+$/g, "")
            .trim() || "Untitled"
    );
};

const parsePdfDate = (value) => {
    const text = firstValue(value);

    if (text === "") return "";

    const match = text.match(/^D:(\d{4})(\d{2})?(\d{2})?/);

    if (match) {
        return `${match[1]}${match[2] ? `-${match[2]}` : ""}${match[3] ? `-${match[3]}` : ""}`;
    }

    return text;
};

export function extractPdfMetadata({ info = {}, xmp = {}, fileName = "" } = {}) {
    const title = firstValue(info.Title) || firstValue(xmp["dc:title"]) || cleanPdfTitle(fileName);
    const author = firstValue(info.Author) || firstValue(xmp["dc:creator"]);
    const contributor = firstValue(info.Contributor) || firstValue(xmp["dc:contributor"]);
    const publisher = firstValue(info.Publisher) || firstValue(xmp["dc:publisher"]);
    const language = firstValue(info.Language) || firstValue(xmp["dc:language"]);
    const isbn = findIsbn([
        allValues(info.ISBN),
        allValues(xmp["dc:identifier"]),
        allValues(xmp["prism:isbn"]),
        allValues(xmp["prism:isbn13"]),
    ]);
    const editionDate =
        parsePdfDate(info.CreationDate) ||
        parsePdfDate(firstValue(xmp["dcterms:created"])) ||
        parsePdfDate(firstValue(xmp["dc:date"]));

    return {
        title,
        authors: author ? [formatAuthorName(author)] : [],
        contributors: contributor ? [contributor] : [],
        publisher,
        language,
        edition_date: editionDate,
        original_published_date: "",
        source_kind: "pdf",
        isbn,
    };
}

const readMetadata = async (pdf, fileName) => {
    const meta = await getMeta(pdf).catch(() => null);
    const info = meta?.info ?? {};
    const xmp = meta?.metadata?.getAll?.() ?? {};

    return extractPdfMetadata({ info, xmp, fileName });
};

export const readPdfPages = async (pdf) => {
    const pages = new Array(pdf.numPages);
    let next = 1;

    const worker = async () => {
        while (next <= pdf.numPages) {
            const pageNumber = next++;
            const page = await pdf.getPage(pageNumber);
            const content = await page.getTextContent();
            pages[pageNumber - 1] = extractPageLines({
                pageNumber,
                view: page.view,
                items: content.items,
            });
        }
    };

    await Promise.all(Array.from({ length: Math.min(PAGE_CONCURRENCY, pdf.numPages) }, worker));

    return pages;
};

const pageHasText = (page, isArtifact) =>
    page.lines.some((line) => !isArtifact(line) && /[\p{L}\p{N}]/u.test(line.text));

const countTocEntries = (nodes) => nodes.reduce((total, node) => total + 1 + countTocEntries(node.children ?? []), 0);

const singleEntryToc = (title, pages, isArtifact) => {
    const page = pages.find((candidate) => pageHasText(candidate, isArtifact)) ?? pages[0];

    if (!page) return [];

    const anchor = `p${String(page.page).padStart(4, "0")}`;

    return [{ title, href: `book.xhtml#${anchor}` }];
};

export async function readPdfBook(bytes, { fileName = "" } = {}) {
    const pdf = await getDocumentProxy(new Uint8Array(bytes));

    try {
        const metadata = await readMetadata(pdf, fileName);
        const pages = await readPdfPages(pdf);
        const bodySize = measureBodySize(pages, (line) => line.artifact);
        const isArtifact = createArtifactFilter(pages, bodySize);
        const textPages = pages.filter((page) => pageHasText(page, isArtifact)).length;

        if (textPages === 0) {
            throw new Error("The PDF has no text layer; OCR is required before indexing");
        }

        const outline = await readPdfOutline(pdf);
        const outlineResult = outlineToToc({ outline, pages, isArtifact, bodySize });
        const typography = extractTypographyToc(pages, bodySize, isArtifact);

        let selected;

        if (countTocEntries(outlineResult.toc) >= 2) {
            selected = { toc: outlineResult.toc };
        } else if (typography.toc.length > 0) {
            selected = { toc: typography.toc };
        } else {
            selected = { toc: singleEntryToc(metadata.title, pages, isArtifact) };
        }

        return {
            metadata,
            toc: {
                title: metadata.title,
                toc: annotateToc(selected.toc),
            },
        };
    } finally {
        pdf.cleanup();
    }
}
