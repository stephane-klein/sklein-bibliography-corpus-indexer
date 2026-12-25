import { basename, extname } from "node:path";
import { getDocumentProxy, getMeta, getResolvedPDFJS } from "unpdf";
import { formatAuthorName } from "../../author-name.js";
import { findIsbn } from "../../isbn.js";
import { annotateToc } from "../toc.js";
import { findStrokedBoxes } from "./boxes.js";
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

const readPageObject = (page, key) =>
    new Promise((resolve) => {
        try {
            if (!page.commonObjs.has(key)) {
                resolve(null);
                return;
            }

            page.commonObjs.get(key, (value) => resolve(value ?? null));
        } catch {
            resolve(null);
        }
    });

const fontStyleOf = (font) => {
    const name = String(font?.name ?? "");
    const italic = /italic|oblique/i.test(name) || /(?:^|[-_ ])it(?:$|[-_ ])/i.test(name);
    const bold = /bold|black|heavy|semibold|demi/i.test(name);

    return { italic, bold };
};

const readFontStyles = async (page, items) => {
    const names = [...new Set(items.map((item) => item.fontName).filter(Boolean))];
    const entries = await Promise.all(names.map(async (name) => [name, fontStyleOf(await readPageObject(page, name))]));

    return new Map(entries);
};

const readPdfPagesParallel = async (pdf, readPage) => {
    const pages = new Array(pdf.numPages);
    let next = 1;

    const worker = async () => {
        while (next <= pdf.numPages) {
            const pageNumber = next++;
            const page = await pdf.getPage(pageNumber);
            pages[pageNumber - 1] = await readPage(pageNumber, page);
        }
    };

    await Promise.all(Array.from({ length: Math.min(PAGE_CONCURRENCY, pdf.numPages) }, worker));

    return pages;
};

export const readPdfPages = async (pdf) =>
    readPdfPagesParallel(pdf, async (pageNumber, page) => {
        const content = await page.getTextContent();
        return extractPageLines({
            pageNumber,
            view: page.view,
            items: content.items,
        });
    });

const resolveTargetPage = async (pdf, cache, reference) => {
    if (!reference || typeof reference !== "object" || !Number.isInteger(reference.num)) return null;

    const key = `${reference.num}:${reference.gen ?? 0}`;
    if (!cache.has(key)) {
        cache.set(
            key,
            pdf
                .getPageIndex(reference)
                .then((pageIndex) => pageIndex + 1)
                .catch(() => null),
        );
    }

    return cache.get(key);
};

const readPageLinks = async (pdf, pageIndexCache, page) => {
    const annotations = await page.getAnnotations().catch(() => []);
    const links = [];

    for (const annotation of annotations) {
        if (annotation?.subtype !== "Link" || !Array.isArray(annotation.dest) || !Array.isArray(annotation.rect)) {
            continue;
        }

        const targetPage = await resolveTargetPage(pdf, pageIndexCache, annotation.dest[0]);
        const targetY = annotation.dest[3];
        if (!Number.isInteger(targetPage) || !Number.isFinite(targetY)) continue;

        links.push({ rect: annotation.rect, targetPage, targetY });
    }

    return links;
};

// The Markdown stage needs the font styles and the operator list to map
// each text fragment to its embedded font name and to find stroked boxes.
// It also keeps internal link annotations to pair footnote markers with notes.
export const readPdfPagesWithStyles = async (pdf) => {
    const pdfjs = await getResolvedPDFJS();
    const pageIndexCache = new Map();

    return readPdfPagesParallel(pdf, async (pageNumber, page) => {
        const [operatorList, content, links] = await Promise.all([
            page.getOperatorList(),
            page.getTextContent(),
            readPageLinks(pdf, pageIndexCache, page),
        ]);
        const fontStyles = await readFontStyles(page, content.items);
        const boxes = findStrokedBoxes(operatorList, pdfjs);
        const result = extractPageLines({
            pageNumber,
            view: page.view,
            items: content.items,
            fontStyles,
            links,
        });
        const lines = result.lines.map((line) => ({
            ...line,
            boxed: boxes.some((box) => line.y >= box.y0 && line.y <= box.y1 && line.x0 < box.x1 && line.x1 > box.x0),
        }));

        return { ...result, lines, links };
    });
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
