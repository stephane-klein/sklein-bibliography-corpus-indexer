// Works on the printed lines of a page. Tells if a paragraph continues on the next
// page, and joins a word that the page break cuts.
//
// The model says which text is the body. The PDF gives the position of the lines.
// Both are needed, because notes can stand below the last line of the body.

import { Counter } from "../lib/counter.js";
import { median, range, round } from "../lib/numbers.js";
import { LETTER, isBlank, lstrip, rstrip } from "../lib/text.js";
import { joinLineHyphens, words } from "./page-text.js";

const CUT_RE = /[\ufffe\u00ad-]\s*\d*\s*$/u;
const SENTENCE_END_RE = /[.!?…:»”"][\s\d)»”"*]*$/u;
export const LOWERCASE_START_RE = /^[«“"(\s*]*[a-zà-ÿœ]/u;
const TOLERANCE = 4;
const SET_IN = 8;
const SAME_SIZE = 1.2;

const END_MARK_RE = /\**$/u;
const START_MARK_RE = /^\**/u;
const CUT_WORD_RE = new RegExp(`(${LETTER}+)-$`, "u");
const FIRST_WORD_RE = new RegExp(`^${LETTER}+(?:-${LETTER}+)*`, "u");
const HYPHEN_WORD_RE = new RegExp(`${LETTER}+(?:-${LETTER}+)*`, "gu");

// Returns the printed lines of a page with their position, in points.
export function textLines(page) {
    return page.withText((text) => {
        const characters = text.characters();
        const groups = [[]];

        characters.forEach((char, index) => {
            if (char === "\r" || char === "\n") groups.push([]);
            else groups.at(-1).push(index);
        });

        return groups.flatMap((group) => {
            const boxes = group
                .filter((index) => !isBlank(characters[index]) && characters[index] !== "\ufffe")
                .map((index) => text.box(index))
                .filter((box) => box[2] > box[0]);

            if (boxes.length === 0) return [];

            return {
                text: group.map((index) => characters[index]).join(""),
                left: Math.min(...boxes.map((box) => box[0])),
                right: Math.max(...boxes.map((box) => box[2])),
                top: Math.max(...boxes.map((box) => box[3])),
                height: median(boxes.map((box) => box[3] - box[1])),
            };
        });
    });
}

const lineWords = new WeakMap();

function wordsOf(line) {
    if (!lineWords.has(line)) lineWords.set(line, words(line.text));

    return lineWords.get(line);
}

// Returns the index of the line that holds the start or the end of a block, or -1.
//
// wanted is the list of the words of the block. The very first and last words come
// last, because a page break or a note call can change them.
export function findLine(lines, wanted, { fromEnd }) {
    const flat = lines.flatMap((line, index) => wordsOf(line).map((word) => [word, index]));
    const size = Math.min(3, wanted.length);

    if (size === 0) return -1;

    const starts = range(0, flat.length - size + 1);
    if (fromEnd) starts.reverse();

    for (const offset of [...range(1, Math.min(12, wanted.length - size + 1)), 0]) {
        const partStart = fromEnd ? wanted.length - offset - size : offset;
        const found = starts.find((start) =>
            range(0, size).every((index) => flat[start + index][0] === wanted[partStart + index]),
        );

        if (found !== undefined) {
            const index = fromEnd ? found + size - 1 + offset : found - offset;
            return flat[Math.min(Math.max(index, 0), flat.length - 1)][1];
        }
    }

    return -1;
}

// Tells if the last body block of a page continues on the next page.
//
// endText is the last body block of the page. startText is the first body block of
// the next page. Both are plain text. Call this function only for two blocks of the
// same kind: two paragraphs, or two paragraphs of a quotation.
export function isSameParagraph(lines, endText, nextLines, startText) {
    if (CUT_RE.test(endText) || LOWERCASE_START_RE.test(startText)) return true;
    if (!SENTENCE_END_RE.test(endText)) return true;

    const last = findLine(lines, words(endText), { fromEnd: true });
    const first = findLine(nextLines, words(startText), { fromEnd: false });

    if (last < 0 || first < 0) return false;

    const lastLine = lines[last];
    const firstLine = nextLines[first];
    const rights = lines
        .slice(0, last + 1)
        .filter((line) => Math.abs(line.height - lastLine.height) < SAME_SIZE)
        .map((line) => line.right)
        .sort((a, b) => a - b);
    const lefts = new Counter(
        nextLines
            .filter((line) => Math.abs(line.height - firstLine.height) < SAME_SIZE)
            .map((line) => round(line.left)),
    );
    const margin = rights[Math.floor(0.9 * (rights.length - 1))];

    return margin - lastLine.right < TOLERANCE && Math.abs(firstLine.left - lefts.mostCommon()) < TOLERANCE;
}

// Returns the usual value of the even and the odd page indexes.
export function usualBySide(pages, valuesOf) {
    const counts = [new Counter(), new Counter()];

    for (const [index, page] of pages) counts[index % 2].update(valuesOf(page));

    return counts.map((count) => count.mostCommon() ?? 0);
}

// Returns the usual left margin of the even and the odd page indexes.
export const bodyMargins = (bookLines) =>
    usualBySide(bookLines.entries(), (lines) =>
        lines.filter((line) => line.text.length > 40).map((line) => round(line.left)),
    );

// Returns the printed lines of a block. text is the block, as plain text.
export function findBlock(lines, text) {
    const wanted = words(text);
    const first = findLine(lines, wanted, { fromEnd: false });
    const last = findLine(lines, wanted, { fromEnd: true });

    return first < 0 || last < first ? [] : lines.slice(first, last + 1);
}

// Returns how far a block stands from the body margin, in points. The first line
// does not count, because a paragraph often starts with an indent. Returns null for
// a block that is not found.
export function blockOffset(lines, text, margin) {
    const block = findBlock(lines, text);

    if (block.length === 0) return null;

    return median((block.length > 1 ? block.slice(1) : block).map((line) => line.left)) - margin;
}

// Tells if a block continues the quotation of the previous page.
//
// quoteOffset is the blockOffset() of the quotation on its own page. A paragraph of
// one line shows only its indent. So the block must stand almost as far from the
// margin as the quotation.
export function continuesQuotation(lines, text, margin, quoteOffset) {
    const offset = blockOffset(lines, text, margin);

    return offset !== null && offset > Math.max(SET_IN, 0.6 * quoteOffset);
}

// Counts the words of the book, with their inner hyphens.
export function bookWords(rawPages) {
    const counts = new Counter();

    for (const raw of rawPages) counts.update(joinLineHyphens(raw).toLowerCase().match(HYPHEN_WORD_RE) ?? []);

    return counts;
}

// Joins the two parts of a paragraph. counts comes from bookWords().
//
// The page break can also cut a text in italics or in bold. Then the first part
// ends with the same mark as the start of the second part.
export function joinTexts(endText, startText, counts) {
    let end = rstrip(endText);
    let start = lstrip(startText);
    const endMark = END_MARK_RE.exec(end)[0];

    if (endMark && endMark === START_MARK_RE.exec(start)[0]) {
        end = end.slice(0, -endMark.length);
        start = start.slice(endMark.length);
    }

    const cut = CUT_WORD_RE.exec(end);
    const follow = FIRST_WORD_RE.exec(start);

    if (!cut || !follow) return `${end} ${start}`;

    const [first, second] = [cut[1], follow[0]];
    const whole = counts.get((first + second).toLowerCase());
    const hyphenated = counts.get(`${first}-${second}`.toLowerCase());

    if (hyphenated > whole || (whole === 0 && /^\p{Lu}/u.test(second))) return end + start;

    return end.slice(0, -1) + start;
}
