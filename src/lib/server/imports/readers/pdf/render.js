import { findHeadingBlock } from "./headings.js";

const SENTENCE_END = /[.!?…]["»”]?$/;
const TRAILING_HYPHEN = /[-‐]$/;

const escapeHtml = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (value) => escapeHtml(String(value)).replace(/"/g, "&quot;");

const flattenToc = (nodes, level = 1) =>
    nodes.flatMap((node) => [{ ...node, level }, ...(node.children ? flattenToc(node.children, level + 1) : [])]);

const levelOf = (entry) => Math.max(1, Math.min(6, entry.level ?? 2));

const anchorOf = (entry) => entry.href.split("#")[1];

const runsOfLine = (line) => line.runs ?? [{ text: line.text, italic: false, bold: false }];

const mergeRuns = (left, right) => {
    const merged = [...left];

    for (const run of right) {
        if (!run.text) continue;

        const last = merged[merged.length - 1];

        if (
            last &&
            last.italic === run.italic &&
            last.bold === run.bold &&
            (last.link ?? null) === (run.link ?? null)
        ) {
            merged[merged.length - 1] = { ...last, text: last.text + run.text };
        } else {
            merged.push({ ...run });
        }
    }

    return merged;
};

const trimTrailingHyphen = (runs) => {
    const last = runs[runs.length - 1];

    if (!last) return runs;
    if (last.text.length <= 1) return runs.slice(0, -1);

    return [...runs.slice(0, -1), { ...last, text: last.text.slice(0, -1) }];
};

const appendLineRuns = (runs, line, previousEnded) => {
    const endsHyphen = TRAILING_HYPHEN.test(previousEnded);
    const joinsWithoutSpace = endsHyphen && /^\p{Ll}/u.test(line.text);
    const base = joinsWithoutSpace ? trimTrailingHyphen(runs) : runs;
    const lineRuns = runsOfLine(line);
    const last = base[base.length - 1];
    const first = lineRuns[0];
    const spaceStyle =
        last && first && last.italic === first.italic && last.bold === first.bold
            ? { italic: last.italic, bold: last.bold }
            : { italic: false, bold: false };
    const spaced = base.length > 0 && !joinsWithoutSpace ? mergeRuns(base, [{ text: " ", ...spaceStyle }]) : base;

    return mergeRuns(spaced, lineRuns);
};

const renderRuns = (runs) =>
    runs
        .map((run) => {
            if (run.link?.footnote) {
                const { refId, noteId } = run.link.footnote;
                return `<a id="${escapeAttribute(refId)}" href="#${escapeAttribute(noteId)}">${escapeHtml(run.text)}</a>`;
            }

            let html = escapeHtml(run.text);
            if (run.bold) html = `<strong>${html}</strong>`;
            if (run.italic) html = `<em>${html}</em>`;
            return html;
        })
        .join("");

const definitionRuns = (lines) => {
    const [first, ...rest] = lines;
    if (!first) return [];

    return rest.reduce((runs, line, index) => {
        const previous = index === 0 ? first : rest[index - 1];
        return appendLineRuns(runs, line, previous.text);
    }, runsOfLine(first));
};

const renderFootnoteDefinition = (definition) => {
    const content = renderRuns(definitionRuns(definition.lines));

    return definition.refs
        .map(
            (reference) =>
                `<div id="${escapeAttribute(reference.noteId)}">` +
                `<a href="#${escapeAttribute(reference.refId)}">↑</a>` +
                `<p>${content}</p></div>\n`,
        )
        .join("");
};

const renderParagraph = (runs) => `<p>${renderRuns(runs)}</p>\n`;

const renderImage = (image) => `<p><img src="${escapeAttribute(image.src)}" alt="${escapeAttribute(image.alt)}"></p>\n`;

const renderBlocks = (blocks) =>
    blocks
        .map((block) => {
            if (block.type === "raw") return block.html;
            if (block.type === "heading") {
                const tag = `h${block.level}`;
                const footnotes = (block.footnotes ?? []).map((run) => renderRuns([run])).join("");
                return `<${tag} id="${escapeAttribute(block.anchor)}">${escapeHtml(block.title)}${footnotes}</${tag}>\n`;
            }
            if (block.type === "paragraph") return renderParagraph(block.runs);
            if (block.type === "image") return renderImage(block.image);
            if (block.type === "quote") {
                const paragraphs = block.paragraphs.map(renderParagraph).join("");
                const attribution = block.attribution ? renderParagraph(block.attribution) : "";
                return `<blockquote>\n${paragraphs}${attribution}</blockquote>\n`;
            }
            if (block.type === "callout") {
                const paragraphs = block.paragraphs.map(renderParagraph).join("");
                return `<aside class="callout" data-callout="encadre">\n${paragraphs}</aside>\n`;
            }
            if (block.type === "footnote-definition") return renderFootnoteDefinition(block.definition);
            return "";
        })
        .join("");

const entryPage = (entry) => {
    const match = /#p(\d{4})/.exec(entry.href ?? "");
    return match ? Number.parseInt(match[1], 10) : null;
};

const looksLikePrintedTable = (page, isArtifact) => {
    const lines = page.lines.filter((line) => !isArtifact(line));

    return lines.filter((line) => /\.{3,}|…|\s\d{1,4}$/.test(line.text)).length >= 4;
};

const CONTENTS_TITLE = /^(?:table des matières|table des matieres|contents|sommaire)$/i;

const looksLikeContentsPage = (lines) => lines.some((line) => CONTENTS_TITLE.test(line.text.trim()));

const looksLikeContentsContinuation = (lines, bodyColumn, bodySize) => {
    if (bodyColumn === null) return false;

    const candidates = lines.filter((line) => !line.allBold && /\p{L}/u.test(line.text));
    if (candidates.length < 3) return false;

    const indented = candidates.filter(
        (line) => line.x0 - bodyColumn.left > bodySize * 0.5 && bodyColumn.right - line.x1 > bodySize * 0.5,
    );
    const justified = candidates.filter(
        (line) => line.x0 <= bodyColumn.left + bodySize * 0.5 && line.x1 >= bodyColumn.right - bodySize * 0.5,
    );

    return indented.length / candidates.length >= 0.7 && justified.length === 0;
};

export const renderBookHtml = ({
    pages,
    toc,
    isArtifact,
    bodySize,
    endAnchor,
    imagesByPage = new Map(),
    bodyColumn = null,
}) => {
    const entries = flattenToc(toc);
    const pagesByNumber = new Map(pages.map((page) => [page.page, page]));
    const contentLinesOf = (page) => page.lines.filter((line) => !isArtifact(line) && /[\p{L}\p{N}]/u.test(line.text));
    const pageHasContent = (page) => contentLinesOf(page).length > 0 || (imagesByPage.get(page.page)?.length ?? 0) > 0;
    const resolveRenderPage = (entry) => {
        const originalPageNumber = entryPage(entry);
        const startPage = pagesByNumber.get(originalPageNumber);
        if (!startPage) return originalPageNumber;

        if (findHeadingBlock(contentLinesOf(startPage), entry.title, startPage.height, bodySize).count > 0) {
            return originalPageNumber;
        }

        for (let pageNumber = originalPageNumber + 1; pageNumber <= pages.length; pageNumber += 1) {
            const page = pagesByNumber.get(pageNumber);
            if (!page) break;

            const lines = contentLinesOf(page);
            if (findHeadingBlock(lines, entry.title, page.height, bodySize).count > 0) return page.page;
            if (pageHasContent(page)) break;
        }

        return originalPageNumber;
    };
    const entriesByPage = new Map();
    for (const entry of entries) {
        const page = resolveRenderPage(entry);
        if (!Number.isInteger(page)) continue;
        if (!entriesByPage.has(page)) entriesByPage.set(page, []);
        entriesByPage.get(page).push(entry);
    }
    const endPage = endAnchor ? Number.parseInt(endAnchor.slice(1, 5), 10) : null;
    const blocks = [];
    let paragraph = null;
    let special = null;
    let inContents = false;

    const pushParagraph = () => {
        if (!paragraph) return;
        blocks.push({ type: "paragraph", runs: paragraph.runs });
        paragraph = null;
    };

    const flushSpecial = () => {
        if (!special) return;

        const paragraphs = special.paragraphs.map((item) => item.runs);

        if (special.kind === "bold") {
            const previous = blocks[blocks.length - 1];

            if (previous?.type === "quote" && !previous.attribution) {
                const joined = paragraphs.reduce((runs, current, index) =>
                    index === 0
                        ? current
                        : mergeRuns(runs, mergeRuns([{ text: " ", italic: false, bold: false }], current)),
                );
                previous.attribution = mergeRuns([{ text: "— ", italic: false, bold: false }], joined);
            } else {
                for (const runs of paragraphs) blocks.push({ type: "paragraph", runs });
            }
        } else if (special.kind === "box") {
            blocks.push({ type: "callout", paragraphs });
        } else {
            blocks.push({ type: "quote", paragraphs, attribution: null });
        }

        special = null;
    };

    const startParagraph = (line) => {
        paragraph = {
            page: line.page,
            y: line.y,
            size: line.size,
            x0: line.x0,
            runs: runsOfLine(line),
            ended: line.text,
        };
    };

    const sameLargeStyle = (line) => {
        const previousSize = paragraph.size ?? bodySize;
        const large = bodySize * 1.15;

        return (
            previousSize >= large &&
            line.size >= large &&
            Math.abs(line.size - previousSize) <= Math.max(1, previousSize * 0.1)
        );
    };

    const appendParagraphLine = (line, nextLine) => {
        const pageChanged = line.page !== paragraph.page;
        const gap = paragraph.y - line.y;
        const gapLimit = sameLargeStyle(line)
            ? Math.max(bodySize, Math.max(paragraph.size, line.size)) * 1.7
            : bodySize * 1.7;
        const nextStartsAtBodyLeft =
            bodyColumn !== null &&
            nextLine !== null &&
            nextLine !== undefined &&
            nextLine.x0 - bodyColumn.left <= bodySize * 0.5;
        const indentedStart =
            bodyColumn !== null &&
            nextStartsAtBodyLeft &&
            Math.abs(line.size - bodySize) <= bodySize * 0.2 &&
            SENTENCE_END.test(paragraph.ended) &&
            line.x0 - bodyColumn.left > bodySize * 0.7 &&
            (paragraph.x0 ?? bodyColumn.left) - bodyColumn.left <= bodySize * 0.5;
        const startsNew = indentedStart
            ? true
            : pageChanged
              ? !TRAILING_HYPHEN.test(paragraph.ended) && SENTENCE_END.test(paragraph.ended)
              : gap > gapLimit;

        if (startsNew) {
            pushParagraph();
            startParagraph(line);
            return;
        }

        paragraph.runs = appendLineRuns(paragraph.runs, line, paragraph.ended);
        paragraph.y = line.y;
        paragraph.size = line.size;
        paragraph.x0 = line.x0;
        paragraph.page = line.page;
        paragraph.ended = line.text;
    };

    const specialKindOf = (line) => (line.boxed ? "box" : line.allBold ? "bold" : "indent");

    const isSpecialLine = (line) =>
        line.boxed === true ||
        (bodyColumn !== null &&
            Math.abs(line.size - bodySize) <= bodySize * 0.2 &&
            line.x0 - bodyColumn.left > bodySize * 0.7 &&
            bodyColumn.right - line.x1 > bodySize * 0.7);

    const matchesSpecial = (line) => {
        if (!special) return false;
        if (special.kind !== specialKindOf(line)) return false;
        if (special.kind === "indent" && Math.abs(line.x0 - special.x0) > Math.max(2, bodySize * 0.4)) {
            return false;
        }

        return true;
    };

    const startSpecial = (line) => {
        special = {
            kind: specialKindOf(line),
            x0: line.x0,
            page: line.page,
            y: line.y,
            paragraphs: [
                {
                    page: line.page,
                    y: line.y,
                    runs: runsOfLine(line),
                    ended: line.text,
                },
            ],
        };
    };

    const appendSpecialLine = (line) => {
        const current = special.paragraphs[special.paragraphs.length - 1];
        const pageChanged = line.page !== current.page;
        const gap = current.y - line.y;

        if (!pageChanged && gap > bodySize * 1.7) {
            special.paragraphs.push({
                page: line.page,
                y: line.y,
                runs: runsOfLine(line),
                ended: line.text,
            });
        } else {
            current.runs = appendLineRuns(current.runs, line, current.ended);
            current.page = line.page;
            current.y = line.y;
            current.ended = line.text;
        }

        special.page = line.page;
        special.y = line.y;
    };

    const handleLine = (line, specialAllowed, nextLine) => {
        if (line.footnoteDefinition) {
            pushParagraph();
            flushSpecial();
            blocks.push({ type: "footnote-definition", definition: line.footnoteDefinition });
            return;
        }

        if (line.footnoteContinuation) return;

        if (specialAllowed && isSpecialLine(line)) {
            if (paragraph) pushParagraph();

            if (matchesSpecial(line)) {
                appendSpecialLine(line);
                return;
            }

            flushSpecial();
            startSpecial(line);
            return;
        }

        flushSpecial();

        if (paragraph) {
            appendParagraphLine(line, nextLine);
        } else {
            startParagraph(line);
        }
    };

    for (const page of pages) {
        if (page.page === endPage) {
            pushParagraph();
            flushSpecial();
            blocks.push({ type: "raw", html: `<span id="${escapeAttribute(endAnchor)}"></span>\n` });
        }

        const allLines = page.lines.filter((line) => !isArtifact(line));
        const lines = allLines.filter((line) => /[\p{L}\p{N}]/u.test(line.text));
        const pageImages = imagesByPage.get(page.page) ?? [];

        if (looksLikeContentsPage(allLines)) {
            inContents = true;
        } else if (inContents && !looksLikeContentsContinuation(allLines, bodyColumn, bodySize)) {
            inContents = false;
        }

        const pageEntries = entriesByPage.get(page.page) ?? [];

        if (lines.length === 0) {
            pushParagraph();
            flushSpecial();
            for (const anchor of new Set(pageEntries.map((entry) => anchorOf(entry)))) {
                blocks.push({ type: "raw", html: `<span id="${escapeAttribute(anchor)}"></span>\n` });
            }
            for (const image of pageImages) blocks.push({ type: "image", image });
            continue;
        }

        const specialAllowed = !inContents && !looksLikePrintedTable(page, isArtifact);
        const pageAnchor = `p${String(page.page).padStart(4, "0")}`;
        const consumedLineIndexes = new Set();
        const headingElements = [];
        let cursor = 0;

        if (pageEntries.length > 0) {
            if (anchorOf(pageEntries[0]) !== pageAnchor) {
                pushParagraph();
                flushSpecial();
                blocks.push({ type: "raw", html: `<span id="${escapeAttribute(pageAnchor)}"></span>\n` });
            }

            for (const entry of pageEntries) {
                const level = levelOf(entry);
                const anchor = anchorOf(entry);
                const block = findHeadingBlock(lines.slice(cursor), entry.title, page.height, bodySize);

                if (block.count > 0) {
                    const start = cursor + block.start;
                    for (let index = start; index < start + block.count; index++) {
                        consumedLineIndexes.add(index);
                    }
                    const footnotes = lines
                        .slice(start, start + block.count)
                        .flatMap((line) => runsOfLine(line))
                        .filter((run) => run.link?.footnote);
                    headingElements.push({
                        type: "heading",
                        y: lines[start].y,
                        order: start - 0.5,
                        heading: { level, anchor, title: entry.title, footnotes },
                    });
                    cursor = start + block.count;
                } else {
                    headingElements.push({
                        type: "heading",
                        y: Number.POSITIVE_INFINITY,
                        order: -1,
                        heading: { level, anchor, title: entry.title },
                    });
                }
            }
        }

        const elements = [
            ...lines
                .map((line, index) =>
                    consumedLineIndexes.has(index) ? null : { type: "line", y: line.y, order: index, line },
                )
                .filter((element) => element !== null),
            ...headingElements,
            ...pageImages.map((image, index) => ({
                type: "image",
                y: image.bounds ? image.bounds.y + image.bounds.height / 2 : Number.NEGATIVE_INFINITY,
                order: lines.length + index,
                image,
            })),
        ].sort((left, right) => right.y - left.y || left.order - right.order);

        const nextLineByLine = new Map();
        let followingLine = null;
        for (let index = elements.length - 1; index >= 0; index -= 1) {
            const element = elements[index];
            if (element.type === "line") {
                nextLineByLine.set(element.line, followingLine);
                followingLine = element.line;
            } else {
                followingLine = null;
            }
        }

        for (const element of elements) {
            if (element.type === "heading") {
                pushParagraph();
                flushSpecial();
                blocks.push({ type: "heading", ...element.heading });
            } else if (element.type === "image") {
                pushParagraph();
                flushSpecial();
                blocks.push({ type: "image", image: element.image });
            } else {
                handleLine(element.line, specialAllowed, nextLineByLine.get(element.line));
            }
        }
    }

    pushParagraph();
    flushSpecial();

    return renderBlocks(blocks);
};
