import { findHeadingBlock } from "./headings.js";

const ARTIFACT_TITLE = /^(couverture|cover|quatrième de couverture|back cover|achevé d['’]imprimer|colophon)$/i;
const BACK_MATTER_TITLE = /^(table|table des matières|contents|sommaire|achevé d['’]imprimer|colophon)$/i;

const pageAnchor = (page) => `p${String(page).padStart(4, "0")}`;

const cleanTitle = (value) =>
    String(value ?? "")
        .replace(/\s+/g, " ")
        .trim();

const resolveDestination = async (pdf, destination) => {
    try {
        let value = destination;
        if (typeof value === "string") value = await pdf.getDestination(value);
        if (!Array.isArray(value) || value.length === 0) return null;
        const reference = value[0];
        if (!reference || typeof reference !== "object") return null;
        const pageIndex = await pdf.getPageIndex(reference);
        if (!Number.isInteger(pageIndex) || pageIndex < 0) return null;
        const top = typeof value[3] === "number" ? value[3] : null;
        return { page: pageIndex + 1, top };
    } catch {
        return null;
    }
};

export const readPdfOutline = async (pdf) => {
    const outline = await pdf.getOutline().catch(() => null);
    if (!Array.isArray(outline)) return [];

    const walk = async (items) => {
        const entries = [];
        for (const item of items) {
            const title = cleanTitle(item?.title);
            const destination = await resolveDestination(pdf, item?.dest);
            const children = await walk(Array.isArray(item?.items) ? item.items : []);
            if (!title && children.length === 0) continue;
            entries.push({
                title,
                ...(destination ?? {}),
                ...(children.length > 0 ? { children } : {}),
            });
        }
        return entries;
    };

    return walk(outline);
};

const flattenEntries = (entries) => entries.flatMap((entry) => [entry, ...flattenEntries(entry.children ?? [])]);

const NUMBERING = /^([IVXLCDM]+|\d+)[.\-–—]\s+/i;

const isWorkTitle = (entry, pages, isArtifact, bodySize) => {
    if (!/[A-ZÀ-Ý]/.test(entry.title) || entry.title !== entry.title.toLocaleUpperCase("fr")) return false;
    if (entry.title.split(/\s+/).length < 2) return false;
    if (NUMBERING.test(entry.title)) return false;
    const page = pages[entry.page - 1];
    if (!page) return false;
    const sizes = page.lines
        .filter((line) => !isArtifact(line) && line.upper && line.centered)
        .map((line) => line.size);
    return sizes.length > 0 && Math.max(...sizes) >= bodySize * 1.15;
};

const groupFlatOutline = (entries, pages, isArtifact, bodySize) => {
    const works = [];
    let current = null;
    for (const entry of entries) {
        if (isWorkTitle(entry, pages, isArtifact, bodySize)) {
            current = { ...entry, children: [] };
            works.push(current);
        } else if (current) {
            current.children.push(entry);
        }
    }
    if (works.length === 0) return null;
    return works.map((work) => (work.children.length > 0 ? work : { ...work, children: undefined }));
};

const pageHasContent = (page, isArtifact) =>
    page.lines.some((line) => !isArtifact(line) && /[\p{L}\p{N}]/u.test(line.text));

const resolveEntryPage = ({ entry, title, pages, isArtifact, bodySize }) => {
    const startPage = Number.isInteger(entry.page) && entry.page > 0 ? pages[entry.page - 1] : null;
    if (!startPage) return { page: null, block: { start: -1, count: 0 } };

    const startLines = startPage.lines.filter((line) => !isArtifact(line));
    const block = findHeadingBlock(startLines, title, startPage.height, bodySize);
    if (block.count > 0) return { page: startPage, block };

    for (let pageNumber = startPage.page + 1; pageNumber <= pages.length; pageNumber++) {
        const page = pages[pageNumber - 1];
        const lines = page.lines.filter((line) => !isArtifact(line));
        const nextBlock = findHeadingBlock(lines, title, page.height, bodySize);
        if (nextBlock.count > 0) return { page, block: nextBlock };
        if (pageHasContent(page, isArtifact)) break;
    }

    return { page: startPage, block };
};

const buildToc = (entries, pages, isArtifact, bodySize, level = 1, blockIndexByPage = new Map()) => {
    const nodes = [];
    for (const entry of entries) {
        const title = cleanTitle(entry.title);
        if (!title || ARTIFACT_TITLE.test(title) || BACK_MATTER_TITLE.test(title)) continue;

        const { page, block } = resolveEntryPage({ entry, title, pages, isArtifact, bodySize });
        let href = null;
        if (page) {
            if (block.count > 0) {
                const index = (blockIndexByPage.get(page.page) ?? 0) + 1;
                blockIndexByPage.set(page.page, index);
                href = `book.xhtml#${pageAnchor(page.page)}-b${index}`;
            } else {
                href = `book.xhtml#${pageAnchor(page.page)}`;
            }
        }

        const children = buildToc(entry.children ?? [], pages, isArtifact, bodySize, level + 1, blockIndexByPage);
        const resolvedHref = href ?? children[0]?.href ?? null;
        if (!resolvedHref && children.length === 0) continue;

        nodes.push({
            title,
            ...(resolvedHref ? { href: resolvedHref } : {}),
            page: page?.page ?? null,
            level,
            ...(children.length > 0 ? { children } : {}),
        });
    }
    return nodes;
};

const findBackMatterPage = (entries, pages, isArtifact, lastContentPage) => {
    const candidates = [];
    const fromOutline = flattenEntries(entries).find(
        (entry) => Number.isInteger(entry.page) && entry.page > lastContentPage && BACK_MATTER_TITLE.test(entry.title),
    );
    if (fromOutline) candidates.push(fromOutline.page);

    for (const page of pages) {
        if (page.page <= lastContentPage) continue;
        const line = page.lines
            .filter((candidate) => !isArtifact(candidate))
            .find((candidate) => BACK_MATTER_TITLE.test(candidate.text));
        if (line) {
            candidates.push(page.page);
            break;
        }
    }

    return candidates.length > 0 ? Math.min(...candidates) : null;
};

export const outlineToToc = ({ outline, pages, isArtifact, bodySize }) => {
    if (outline.length === 0) {
        return { toc: [], endAnchor: null };
    }

    const flat = outline.every((entry) => !(entry.children?.length > 0));
    const groups = flat ? groupFlatOutline(outline, pages, isArtifact, bodySize) : null;
    const toc = buildToc(groups ?? outline, pages, isArtifact, bodySize);

    const contentPages = flattenEntries(toc)
        .filter((entry) => Number.isInteger(entry.page) && !BACK_MATTER_TITLE.test(entry.title))
        .map((entry) => entry.page);
    const lastContentPage = contentPages.length > 0 ? Math.max(...contentPages) : 0;
    const backMatterPage = lastContentPage > 0 ? findBackMatterPage(outline, pages, isArtifact, lastContentPage) : null;

    return {
        toc,
        endAnchor: backMatterPage ? pageAnchor(backMatterPage) : null,
    };
};
