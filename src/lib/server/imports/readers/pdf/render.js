import { findHeadingBlock } from "./headings.js";

const SENTENCE_END = /[.!?…]["»”]?$/;
const TRAILING_HYPHEN = /[-‐]$/;

const escapeHtml = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const flattenToc = (nodes, level = 1) =>
    nodes.flatMap((node) => [{ ...node, level }, ...(node.children ? flattenToc(node.children, level + 1) : [])]);

const levelOf = (entry) => Math.max(1, Math.min(6, entry.level ?? 2));

const anchorOf = (entry) => entry.href.split("#")[1];

const imagesHtml = (images) =>
    images.map((image) => `<p><img src="${image.src}" alt="${escapeHtml(image.alt)}"></p>\n`).join("");

export const renderBookHtml = ({ pages, toc, isArtifact, bodySize, endAnchor, imagesByPage = new Map() }) => {
    const entries = flattenToc(toc);
    const entriesByPage = new Map();
    for (const entry of entries) {
        const page = Number.parseInt(entry.href?.split("#")[1]?.slice(1, 5) ?? "", 10);
        if (!Number.isInteger(page)) continue;
        if (!entriesByPage.has(page)) entriesByPage.set(page, []);
        entriesByPage.get(page).push(entry);
    }
    const endPage = endAnchor ? Number.parseInt(endAnchor.slice(1, 5), 10) : null;

    let html = "";
    let paragraph = null;

    const flush = () => {
        if (!paragraph) return;
        html += `<p>${escapeHtml(paragraph.text)}</p>\n`;
        paragraph = null;
    };

    for (const page of pages) {
        if (page.page === endPage) {
            html += `<span id="${endAnchor}"></span>\n`;
        }

        const lines = page.lines.filter((line) => !isArtifact(line) && /[\p{L}\p{N}]/u.test(line.text));
        const pageImages = imagesByPage.get(page.page) ?? [];

        if (lines.length === 0) {
            flush();
            html += imagesHtml(pageImages);
            continue;
        }

        const pageEntries = entriesByPage.get(page.page) ?? [];
        let bodyStart = 0;
        if (pageEntries.length > 0) {
            flush();
            const pageAnchor = `p${String(page.page).padStart(4, "0")}`;
            let pageAnchorInserted = false;
            for (const entry of pageEntries) {
                const block = findHeadingBlock(lines.slice(bodyStart), entry.title, page.height, bodySize);
                const level = levelOf(entry);
                const anchor = anchorOf(entry);
                if (!pageAnchorInserted) {
                    if (anchor !== pageAnchor) html += `<span id="${pageAnchor}"></span>\n`;
                    pageAnchorInserted = true;
                }
                html += `<h${level} id="${anchor}">${escapeHtml(entry.title)}</h${level}>\n`;
                bodyStart += block.count;
            }
        }

        for (const line of lines.slice(bodyStart)) {
            if (!paragraph) {
                paragraph = { text: line.text, y: line.y, page: page.page, ended: line.text };
                continue;
            }

            const indent = line.x0 - page.left > bodySize * 0.7;
            const gap = paragraph.y - line.y > bodySize * 1.7;
            const pageChanged = page.page !== paragraph.page;
            const endsSentence = SENTENCE_END.test(paragraph.ended);
            const endsHyphen = TRAILING_HYPHEN.test(paragraph.ended);
            const startsNew = indent || gap || (pageChanged && !endsHyphen && endsSentence);

            if (startsNew) {
                flush();
                paragraph = { text: line.text, y: line.y, page: page.page, ended: line.text };
                continue;
            }

            if (endsHyphen && /^\p{Ll}/u.test(line.text)) {
                paragraph.text = paragraph.text.slice(0, -1) + line.text;
            } else {
                paragraph.text += ` ${line.text}`;
            }
            paragraph.y = line.y;
            paragraph.page = page.page;
            paragraph.ended = line.text;
        }

        if (pageImages.length > 0) {
            flush();
            html += imagesHtml(pageImages);
        }
    }

    flush();
    return html;
};
