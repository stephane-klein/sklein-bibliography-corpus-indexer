// Reads the words of a page and compares them with a transcription. The text of
// the PDF is the reference for the words. The page image is the reference for the
// structure. Nothing here changes a transcription.

import { Counter } from "../lib/counter.js";
import { range } from "../lib/numbers.js";
import { SequenceMatcher } from "../lib/sequence-matcher.js";
import { LETTER, WORD_CHAR, isBlank, isLetter, splitLines, unescapeHtml } from "../lib/text.js";
import { OBJECT } from "./pdfium.js";

// PDFium writes U+FFFE for a hyphen at the end of a line.
const LINE_HYPHEN_RE = /[\ufffe\u00ad]\s*/gu;
// A dollar sign is often a currency in these books. A formula has no space inside
// its dollar signs, and it needs a LaTeX sign or a single letter.
export const FORMULA_SOURCE =
    "\\$\\$.+?\\$\\$" +
    `|(?<![\\\\$]|${WORD_CHAR})\\$(?=\\S)(?=[^$\\n]*[\\\\^_=<>])[^$\\n]+(?<=\\S)\\$(?![\\d$])` +
    `|(?<![\\\\$]|${WORD_CHAR})\\$[A-Za-z]\\$(?![\\d$])`;
export const FORMULA_RE = new RegExp(FORMULA_SOURCE, "gsu");
const HAS_FORMULA_RE = new RegExp(FORMULA_SOURCE, "su");
const WORD_RE = new RegExp(`${LETTER}+|\\p{Nd}+`, "gu");
const EDGE_LINES = 2;
const MIN_REPEATS = 3;
const LONG_RUN = 4;
const MAX_MOVED_WORDS = 29;

export const FIGURE_MARK = "](figure)";

// Joins the words that a line break cuts. The prompt uses this text.
export const joinLineHyphens = (raw) => raw.replace(LINE_HYPHEN_RE, "");

// Returns the part of the page that images cover, from 0 to 1.
function imageShare(page) {
    const [left, bottom, right, top] = page.cropBox;
    let area = 0;

    for (const [x1, y1, x2, y2] of page.objectBoxes([OBJECT.image], 4)) {
        const width = Math.min(x2, right) - Math.max(x1, left);
        const height = Math.min(y2, top) - Math.max(y1, bottom);
        area += Math.max(0, width) * Math.max(0, height);
    }

    return Math.min(1, area / ((right - left) * (top - bottom)));
}

// Tells if the book is a scan: images cover most of its pages.
export function isScanned(pdf) {
    const step = Math.max(1, Math.floor(pdf.pageCount / 40));
    const shares = range(0, pdf.pageCount, step).map((index) => pdf.withPage(index, imageShare));

    return shares.filter((share) => share >= 0.5).length > shares.length / 2;
}

// Splits a text into words that can be compared. Accents matter, case does not.
export function words(text) {
    const plain = text.replaceAll("\u00ad", "").normalize("NFKC").toLowerCase();

    return plain.replaceAll("œ", "oe").replaceAll("æ", "ae").match(WORD_RE) ?? [];
}

// Counts every word of the book.
export function vocabulary(rawPages) {
    const counts = new Counter();

    for (const raw of rawPages) counts.update(words(joinLineHyphens(raw)));

    return counts;
}

const lineKey = (line) =>
    line
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^\p{L}\p{N}]/gu, "")
        .replace(/\p{Nd}+/gu, "#");

function edgeLines(raw) {
    const lines = splitLines(raw).filter((line) => !isBlank(line));

    if (lines.length <= 2 * EDGE_LINES) return lines;

    return [...lines.slice(0, EDGE_LINES), ...lines.slice(-EDGE_LINES)];
}

// Finds the running headers, running footers and page numbers of a book.
export function furnitureKeys(rawPages) {
    const counts = new Counter();

    for (const raw of rawPages) counts.update(new Set(edgeLines(raw).map(lineKey)));

    return new Set([...counts.entries()].filter(([key, count]) => key && count >= MIN_REPEATS).map(([key]) => key));
}

function furnitureWords(raw, keys) {
    const found = new Counter();

    for (const line of edgeLines(raw)) {
        if (keys.has(lineKey(line))) found.update(words(line));
    }

    return found;
}

// Removes the Markdown signs and the formulas. Keeps every printed word.
export function markdownToText(markdown) {
    const text = markdown
        .replace(/<!--.*?-->/gsu, " ")
        .replace(FORMULA_RE, " ")
        .replace(/!\[([^\]]*)\]\([^)\n]*\)/gu, " $1 ")
        .replace(/\[![A-Z]+\]/gu, " ")
        .replaceAll("[^previous]:", " ")
        .replace(/\[\^([^\]]+)\]:?/gu, " $1 ")
        .replace(/\]\([^)\n]*\)/gu, " ")
        .replace(/<\/?(?:sup|sub|i|b|em|strong)>/gu, "")
        .replace(/<[^>\n]+>/gu, " ");

    return unescapeHtml(text).replace(/[*\\`]/gu, "");
}

export const countWords = (markdown) => words(markdownToText(markdown)).length;

// Lists the words that differ between the text of the PDF and the Markdown. A word
// that only moved on the page is not a difference. A lost running header neither.
export function pageDifferences(raw, markdown, furniture) {
    const left = words(joinLineHyphens(raw));
    const right = words(markdownToText(markdown));
    const lost = new Counter(left).minus(new Counter(right)).minus(furnitureWords(raw, furniture));
    const added = new Counter(right).minus(new Counter(left));
    const differences = [];

    for (const [i1, i2, j1, j2] of new SequenceMatcher(left, right, { autojunk: false }).differences()) {
        if (left.slice(i1, i2).join("") === right.slice(j1, j2).join("")) continue;

        const pdf = left.slice(i1, i2).filter((word) => lost.get(word) > 0);
        const written = right.slice(j1, j2).filter((word) => added.get(word) > 0);

        if (pdf.length === 0 && written.length === 0) continue;

        differences.push({
            kind: pdf.length && written.length ? "changed" : pdf.length ? "lost" : "added",
            pdf: pdf.join(" "),
            markdown: written.join(" "),
            before: left.slice(Math.max(0, i1 - 4), i1).join(" "),
        });
    }

    return differences;
}

// Finds the longest block that the transcription writes at another place of the page.
// pageDifferences() ignores these words, because none of them is lost.
function longestMovedBlock(raw, markdown) {
    const left = words(joinLineHyphens(raw));
    const right = words(markdownToText(markdown));
    const lost = new Counter(left).minus(new Counter(right));

    return new SequenceMatcher(left, right, { autojunk: false })
        .differences()
        .filter(([i1, i2, j1, j2]) => left.slice(i1, i2).join("") !== right.slice(j1, j2).join(""))
        .map(([i1, i2]) => left.slice(i1, i2).filter((word) => !(lost.get(word) > 0)))
        .reduce((longest, block) => (block.length > longest.length ? block : longest), []);
}

// A few words can move on a correct page: a caption, a running header, a note. The longest
// block on 1433 correct pages has 26 words.
export function movedBlockProblems(raw, markdown) {
    const block = longestMovedBlock(raw, markdown);

    if (block.length <= MAX_MOVED_WORDS) return [];

    return [
        `The text that starts with "${block.slice(0, 8).join(" ")}" is not at its place. Follow the reading order of the page.`,
    ];
}

const isAlphabetic = (word) => Array.from(word).every(isLetter);
const isWord = (word) => word.length >= 3 && isAlphabetic(word);
const splitWords = (text) => text.split(" ").filter(Boolean);

// Keeps the differences that need a second transcription.
//
// In a digital book, every difference is suspect. In a scan, the text layer has
// reading errors. A difference is suspect only when the PDF word is known in the
// book and the word of the model is less frequent, or when several words in a row
// are missing or invented.
export function suspectDifferences(differences, markdown, counts, scanned) {
    const hasFigure = markdown.includes(FIGURE_MARK);
    const hasFormula = HAS_FORMULA_RE.test(markdown);

    return differences.filter((item) => {
        const pdf = splitWords(item.pdf);
        const written = splitWords(item.markdown);

        if (item.kind === "lost" && hasFigure) return false;
        if (item.kind === "lost" && hasFormula && !pdf.some(isWord)) return false;
        if (!scanned) return true;

        const known = pdf.filter((word) => isWord(word) && counts.get(word) >= 2);

        if (item.kind === "lost") return pdf.length >= LONG_RUN || known.length > 0;
        if (item.kind === "added") return written.length >= LONG_RUN || written.some(isWord);

        const best = Math.max(0, ...known.map((word) => counts.get(word)));

        return written.some((word) => isAlphabetic(word) && counts.get(word) < best);
    });
}
