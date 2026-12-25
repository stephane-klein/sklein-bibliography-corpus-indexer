import { titleKey } from "./title-key.js";

const NUMERAL_SCAN = 5;
const HEADING_GAP_RATIO = 1.8;

const ROMAN_OR_ARABIC = /^([IVXLCDM]+|\d+)$/i;
const NUMBERED_LABEL = /^(chapitre|partie|section|livre|chapter|part|book)\b/i;
const NUMBERED_PREFIX = /^([IVXLCDM]+|\d+)[.\-–—]\s+/i;
const TABLE_LINE = /\.{3,}|…|\s\d{1,4}$/;

const isPunctuationOnly = (text) => !/[\p{L}\p{N}]/u.test(text);

const headingStyleScore = (line, bodySize) => {
    const larger = line.size >= bodySize * 1.25;
    const slightlyLarger = line.size >= bodySize * 1.05;

    return (larger ? 4 : slightlyLarger ? 2 : 0) + (line.allBold ? 1 : 0) + (line.centered ? 1 : 0);
};

export const findHeadingBlock = (lines, title, _pageHeight, bodySize = 10) => {
    const expected = titleKey(title);
    if (!expected) return { start: -1, count: 0 };

    const candidates = lines
        .map((line, index) => {
            const key = titleKey(line.text);
            if (key.length < 8 || !expected.includes(key)) return null;

            const exact = key === expected;
            const prefix = expected.startsWith(key);
            const style = headingStyleScore(line, bodySize);
            if (!exact && !prefix && style === 0) return null;

            return {
                index,
                score: (exact ? 4 : prefix ? 2 : 0) + style,
            };
        })
        .filter((candidate) => candidate !== null)
        .sort((left, right) => right.score - left.score || left.index - right.index);

    if (candidates.length === 0) return { start: -1, count: 0 };

    const match = candidates[0].index;

    let start = match;
    for (let index = match - 1; index >= Math.max(0, match - NUMERAL_SCAN); index--) {
        const line = lines[index];
        if (!ROMAN_OR_ARABIC.test(line.text.trim())) continue;
        const key = titleKey(line.text);
        if (key && expected.startsWith(key)) {
            start = index;
            break;
        }
    }

    let end = match;
    for (let index = match + 1; index < lines.length; index++) {
        const line = lines[index];
        const previous = lines[index - 1];
        const gap = previous.y - line.y;
        const sameHeadingSize =
            Math.abs(line.size - previous.size) <= Math.max(1, previous.size * 0.1) && previous.size >= bodySize * 1.25;
        if ((!line.upper || !line.centered) && !sameHeadingSize) break;
        if (line.text.length >= 90) break;
        if (gap > Math.max(bodySize, line.size) * HEADING_GAP_RATIO) break;
        end = index;
    }

    return { start, count: end - start + 1 };
};

const looksLikePrintedTable = (page) => {
    const lines = page.lines.filter((line) => !line.artifact);
    return lines.filter((line) => TABLE_LINE.test(line.text)).length >= 4;
};

const headingLevel = (line, bodySize) => (line.size >= bodySize * 1.25 ? 1 : 2);

const isCandidate = (line, previous, bodySize) => {
    if (line.text.length < 3 || isPunctuationOnly(line.text) || TABLE_LINE.test(line.text)) return false;
    if (line.words > 14) return false;
    const gap = previous ? previous.y - line.y : Number.POSITIVE_INFINITY;
    const separated = gap > bodySize * 0.9;
    const upperCentered = line.upper && line.centered && line.size >= bodySize * 0.95;
    const largeCentered = line.centered && line.size >= bodySize * 1.18;
    const numbered = NUMBERED_LABEL.test(line.text) || NUMBERED_PREFIX.test(line.text);
    return (upperCentered || largeCentered) && (separated || numbered);
};

export const extractTypographyToc = (pages, bodySize, isArtifact) => {
    const roots = [];
    const stack = [];
    const blockIndexByPage = new Map();
    let count = 0;

    for (const page of pages) {
        if (looksLikePrintedTable(page)) continue;
        const lines = page.lines.filter((line) => !isArtifact(line));
        for (let index = 0; index < lines.length; index++) {
            const line = lines[index];
            const previous = index > 0 ? lines[index - 1] : null;
            if (!isCandidate(line, previous, bodySize)) continue;

            const block = [line];
            while (index + 1 < lines.length) {
                const next = lines[index + 1];
                const gap = block[block.length - 1].y - next.y;
                if (!next.upper || !next.centered || next.text.length >= 90) break;
                if (gap > Math.max(bodySize, next.size) * HEADING_GAP_RATIO) break;
                block.push(next);
                index++;
            }

            const title = block.map((item) => item.text).join(" ");
            const level = headingLevel(line, bodySize);
            const blockIndex = (blockIndexByPage.get(page.page) ?? 0) + 1;
            blockIndexByPage.set(page.page, blockIndex);
            const entry = {
                title,
                href: `book.xhtml#p${String(page.page).padStart(4, "0")}-b${blockIndex}`,
            };
            count++;

            while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
            if (stack.length > 0) {
                const parent = stack[stack.length - 1].entry;
                parent.children = [...(parent.children ?? []), entry];
            } else {
                roots.push(entry);
            }
            stack.push({ level, entry });
        }
    }

    return { toc: roots, count };
};
