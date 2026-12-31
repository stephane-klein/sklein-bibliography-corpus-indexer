// Splits the Markdown of one page into blocks, and writes blocks as Markdown.
//
// A block is { kind, text, paragraphs }. Only quotes and callouts use paragraphs.

import { Counter } from "../lib/counter.js";
import { NOT_WORD_CHAR, WORD_EDGE, isBlank, lstrip, rstrip, strip } from "../lib/text.js";
import { isSameParagraph, joinTexts } from "./lines.js";
import { markdownToText } from "./page-text.js";
import { isSignature, withTableHeader } from "./style.js";

const FIGURE_LINE_RE = /^!\[[^\]]*\]\([^)]*\)$/u;
const HEADING_RE = /^#{1,6}\s+/u;
const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+/u;
const SEPARATOR_RE = /^(?:\\?\*[ \t]*)+$/u;
export const CAPTION_RE = new RegExp(
    `^${NOT_WORD_CHAR}*(?:tableau|table|figure|graphique|source|fig\\.?|légende)${WORD_EDGE}`,
    "iu",
);

export const isIndented = (line) => line.startsWith("    ") || line.startsWith("\t");
export const isQuote = (block) => block.kind === "quote" || block.kind === "callout";

export function createBlock(kind, content) {
    return Array.isArray(content) ? { kind, text: "", paragraphs: content } : { kind, text: content, paragraphs: [] };
}

// Tells if a line contains only stars or the star separator sign.
export function isSeparatorLine(line) {
    const text = strip(line);

    return text === "⁂" || SEPARATOR_RE.test(text);
}

function startsBlock(line) {
    const text = strip(line);

    return (
        text.startsWith(">") ||
        line.startsWith("[^") ||
        text.startsWith("|") ||
        text.startsWith("$$") ||
        HEADING_RE.test(lstrip(line)) ||
        FIGURE_LINE_RE.test(text) ||
        isSeparatorLine(line) ||
        LIST_ITEM_RE.test(line)
    );
}

// The model sometimes writes several paragraphs without an empty line between them,
// and sometimes one paragraph on several lines. The printed lines tell which.
function splitTextLines(rawLines, context) {
    const { lines, counts, adjustments } = context;
    const paragraphs = [];

    for (const line of rawLines.map(strip).filter(Boolean)) {
        const previous = paragraphs.at(-1);

        if (
            previous === undefined ||
            /^[«“–]/u.test(line) ||
            !isSameParagraph(lines, markdownToText(previous), lines, markdownToText(line))
        ) {
            paragraphs.push(line);
            continue;
        }

        const joined = joinTexts(previous, line, counts);
        if (joined !== `${previous} ${line}`) adjustments.push([`${previous}\n${line}`, joined]);
        paragraphs[paragraphs.length - 1] = joined;
    }

    return paragraphs;
}

function splitOnBlank(lines) {
    const segments = [[]];

    for (const line of lines) {
        if (isBlank(line)) segments.push([]);
        else segments.at(-1).push(line);
    }

    return segments.filter((segment) => segment.length > 0);
}

function parseQuote(contents, context) {
    const isCallout = strip(contents[0]) === "[!NOTE]";
    const segments = splitOnBlank(isCallout ? contents.slice(1) : contents);
    // The last part is alone when an empty line stands before it. It can be a signature.
    const tail = segments.length > 1 && !isBlank(contents.at(-1)) ? segments.pop().map(strip) : [];
    const paragraphs = segments.flatMap((segment) => splitTextLines(segment, context));

    if (tail.length > 0) {
        const candidate = tail.join(" ");
        const isSigned =
            !isCallout &&
            paragraphs.length > 0 &&
            isSignature(context.lines, markdownToText(candidate), markdownToText(paragraphs.at(-1)));

        paragraphs.push(...(isSigned ? [candidate] : splitTextLines(tail, context)));
    }

    return createBlock(isCallout ? "callout" : "quote", paragraphs);
}

// Splits the Markdown of one page into blocks. lines holds the printed lines of the
// page. Each word that a join changes goes to adjustments, for the word check.
export function splitBlocks(markdown, { lines = [], counts = new Counter(), adjustments = [] } = {}) {
    const context = { lines, counts, adjustments };
    const source = withTableHeader(markdown).split("\n");
    const blocks = [];
    let index = 0;

    const nextFilled = (from) => {
        let ahead = from;
        while (ahead < source.length && isBlank(source[ahead])) ahead += 1;
        return source[ahead];
    };
    // Reads lines while they belong to the block. An empty line belongs to it when the
    // next filled line does.
    const readBlock = (belongs, belongsAfterBlank = () => false) => {
        const start = index;
        index += 1;
        while (index < source.length) {
            if (isBlank(source[index])) {
                const next = nextFilled(index);
                if (next === undefined || !belongsAfterBlank(next)) break;
            } else if (!belongs(source[index])) {
                break;
            }
            index += 1;
        }
        return source.slice(start, index);
    };

    while (index < source.length) {
        const line = source[index];
        const text = strip(line);

        if (!text) {
            index += 1;
        } else if (text.startsWith(">")) {
            const quoted = readBlock((next) => lstrip(next).startsWith(">"));
            blocks.push(
                parseQuote(
                    quoted.map((item) => item.replace(/^\s*>\s?/u, "")),
                    context,
                ),
            );
        } else if (line.startsWith("[^")) {
            blocks.push(createBlock("note", readBlock(isIndented, isIndented).join("\n")));
        } else if (text.startsWith("|")) {
            blocks.push(createBlock("table", readBlock((next) => lstrip(next).startsWith("|")).join("\n")));
        } else if (text.startsWith("$$")) {
            const start = index;
            index += 1;
            if (text.length === 2 || !text.endsWith("$$")) {
                while (index < source.length && !strip(source[index]).endsWith("$$")) index += 1;
                index += 1;
            }
            blocks.push(createBlock("formula", source.slice(start, index).join("\n")));
        } else if (HEADING_RE.test(lstrip(line))) {
            blocks.push(createBlock("heading", text));
            index += 1;
        } else if (FIGURE_LINE_RE.test(text)) {
            blocks.push(createBlock("figure", text));
            index += 1;
        } else if (isSeparatorLine(line)) {
            blocks.push(createBlock("separator", text));
            index += 1;
        } else if (LIST_ITEM_RE.test(line)) {
            const isItem = (next) => LIST_ITEM_RE.test(next);
            const items = readBlock((next) => isItem(next) || isIndented(next) || next.startsWith(" "), isItem);
            blocks.push(createBlock("list", rstrip(items.join("\n"))));
        } else {
            const paragraph = readBlock((next) => !startsBlock(next));
            blocks.push(...splitTextLines(paragraph, context).map((item) => createBlock("paragraph", item)));
        }
    }

    return blocks;
}

export function renderBlock(block) {
    if (!isQuote(block)) return block.text;

    const body = block.paragraphs.map((paragraph) => `> ${paragraph}`).join("\n>\n");

    if (block.kind === "quote") return body;

    return body ? `> [!NOTE]\n${body}` : "> [!NOTE]";
}

export const renderBlocks = (blocks) => blocks.map(renderBlock).filter(Boolean).join("\n\n");

export const blockToText = (block) => markdownToText(renderBlock(block));

// Joins the quotes that follow each other, and the callouts too. A signature ends a
// quote, so the next quote stays alone.
export function mergeQuotes(blocks) {
    const merged = [];

    for (const block of blocks) {
        const last = merged.at(-1);

        if (last && isQuote(block) && last.kind === block.kind && !hasSignature(last)) {
            last.paragraphs.push(...block.paragraphs);
        } else {
            merged.push(block);
        }
    }

    return merged;
}

export const hasSignature = (block) => block.kind === "quote" && (block.paragraphs.at(-1)?.startsWith("-- ") ?? false);
