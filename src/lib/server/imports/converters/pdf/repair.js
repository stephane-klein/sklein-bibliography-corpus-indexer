// Repairs what the model cannot see on a single page.
//
// The model reads one page at a time. So it can write a note as normal text, keep a
// running title, or miss a quotation. These three functions also read the other pages
// and the printed lines. They make no model call.
//
// They change the blocks of the pages. Each text that they remove goes to adjustments,
// for the word check.

import { Counter } from "../lib/counter.js";
import { median, round } from "../lib/numbers.js";
import { SequenceMatcher } from "../lib/sequence-matcher.js";
import { NOT_WORD_CHAR, WORD_CHAR, WORD_EDGE, isBlank, strip, stripChars } from "../lib/text.js";
import { CAPTION_RE, createBlock } from "./blocks.js";
import { findLine, usualBySide } from "./lines.js";
import { createNoteBlock } from "./notes.js";
import { joinLineHyphens, markdownToText, words } from "./page-text.js";

const ITEM_RE = /^\s*(\d+)[.)]\s+(.*)/u;
const NOTE_RE = /^\[\^([^\]\s]+)\]:\s*/u;
const CALL_RE = new RegExp(`\\[\\^([^\\]\\s]+)\\](?!:)|<sup>(${WORD_CHAR}+)</sup>|([⁰¹²³⁴-⁹]+)`, "gu");
const HAS_CALL_RE = new RegExp(CALL_RE.source, "u");
const PRINTED_LABEL_RE = /^\[\^previous\]:\s*(\d{1,3})[.)]\s+/u;
const SHIFTED_LABEL_RE = /^\[\^(\d{1,3})\]:\s*(\d{1,3})[.)]\s+/u;
const ROMAN_RE = new RegExp(`${WORD_EDGE}(?=[XVI])X{0,3}(?:IX|IV|V?I{0,3})${WORD_EDGE}(?!['’])`, "gu");
const LOWER_RE = new RegExp(`^${NOT_WORD_CHAR}*[a-zà-ÿœ]`, "u");
// These three distances are in points.
const TOP = 15;
const SET_IN = 15;
const SHIFT = 36;

// Puts together the pieces of one printed line. A wide space can cut it.
export function printedLines(lines) {
    const result = [];

    for (const line of lines) {
        const last = result.at(-1);

        if (last && Math.abs(line.top - last.top) < 6 && line.left >= last.right - 3) {
            result[result.length - 1] = {
                ...last,
                text: `${last.text} ${line.text}`,
                right: line.right,
                top: Math.max(last.top, line.top),
            };
        } else {
            result.push(line);
        }
    }

    return result;
}

// Returns the printed lines of a paragraph.
//
// findLine() can stop at a wrong place, when the same words stand twice on the page. So
// try three ranges, and keep the one with the closest words.
function blockLines(lines, text) {
    const wanted = words(text);
    const target = new Counter(wanted);
    const first = findLine(lines, wanted, { fromEnd: false });
    const last = findLine(lines, wanted, { fromEnd: true });

    const grow = (start, step) => {
        let index = start;
        let count = words(lines[index].text).length;

        while (count < wanted.length - 2 && lines[index + step]) {
            index += step;
            count += words(lines[index].text).length;
        }

        return lines.slice(Math.min(start, index), Math.max(start, index) + 1);
    };
    const distance = (part) => {
        const printed = new Counter(part.flatMap((line) => words(line.text)));
        return printed.minus(target).total() + target.minus(printed).total();
    };

    const ranges = [];
    if (first >= 0 && last >= first) ranges.push(lines.slice(first, last + 1));
    if (first >= 0) ranges.push(grow(first, 1));
    if (last >= 0) ranges.push(grow(last, -1));

    return ranges.reduce((best, part) => (best && distance(best) <= distance(part) ? best : part), null) ?? [];
}

const textOf = (block) => block.text || block.paragraphs.join("\n");

// --- Notes ---

// Returns the next or the previous page. One removed page can stand between.
function nearPage(pages, index, step) {
    const page = pages[index + step];

    return page && Math.abs(page.number - pages[index].number) <= 2 ? page : null;
}

const labelOf = (block) => NOTE_RE.exec(block.text)?.[1] ?? "previous";

const isNote = (page, block) =>
    page.kind === "notes" && block.kind === "list" ? ITEM_RE.test(block.text) : block.kind === "note";

// Returns the label of each note, from one block to the end of the page.
const labelsOf = (page, start = 0) =>
    page.blocks.slice(start).flatMap((block) => {
        if (block.kind === "note") return [labelOf(block)];
        if (!isNote(page, block)) return [];

        return block.text.split("\n").flatMap((line) => ITEM_RE.exec(line)?.[1] ?? []);
    });

// Returns the position of the first note, or -1 when a heading stands above it.
function firstNote(page) {
    const position = page.blocks.findIndex((block) => block.kind === "heading" || isNote(page, block));

    return position >= 0 && page.blocks[position].kind !== "heading" ? position : -1;
}

// A list ends the page, and the notes of the next page go on with it.
function repairListBeforeNotes({ page, after, adjustments }) {
    const block = page.blocks.at(-1);

    if (page.kind !== "body" || block?.kind !== "list" || after?.kind !== "notes") return false;

    const first = firstNote(after);
    const lines = block.text.split("\n");
    const items = lines.map((line) => ITEM_RE.exec(line));

    if (first < 0 || !items[0]) return false;

    const last = items.findLast(Boolean)[1];

    if (labelsOf(after, first)[0] !== String(Number(last) + 1)) return false;

    const notes = [];

    lines.forEach((line, index) => {
        if (items[index]) {
            const [, number, text] = items[index];
            notes.push(createNoteBlock(number, text));
            adjustments.push([`${number}.`, ""]);
        } else if (!isBlank(line)) {
            notes.at(-1).text += `\n    ${strip(line)}`;
        }
    });
    page.blocks.splice(-1, 1, ...notes);

    return true;
}

// The model gave the first note the number of the last note, but the printed number is the
// next one: "[^18]: 19. The note". The model can also invent the call of this number.
function repairShiftedLabel({ page, raw, scanned, lastLabel, adjustments }) {
    const block = page.blocks.find((item) => item.kind === "note");
    const printed = SHIFTED_LABEL_RE.exec(block?.text ?? "");

    if (!printed || printed[1] !== lastLabel || Number(printed[2]) !== Number(lastLabel) + 1) return false;

    block.text = `[^${printed[2]}]: ${block.text.slice(printed[0].length)}`;
    adjustments.push([`${printed[2]}.`, ""]);

    if (!scanned && !words(joinLineHyphens(raw)).includes(lastLabel)) {
        const call = `[^${lastLabel}]`;

        for (const item of page.blocks.filter(({ kind }) => kind !== "note")) {
            if (item.text) item.text = item.text.replaceAll(call, "");
            if (item.paragraphs) item.paragraphs = item.paragraphs.map((text) => text.replaceAll(call, ""));
        }
    }

    return true;
}

// The model read the last page of the notes as normal text. Its first note has the number
// that follows the last note of the page before. Only the end of a note can stand above.
function repairLastPageOfNotes({ page, before, lastLabel }) {
    if (page.kind !== "body" || before?.kind !== "notes" || lastLabel === null) return false;

    const isNumbered = (block) => block.kind === "note" || (block.kind === "list" && ITEM_RE.test(block.text));
    const first = page.blocks.findIndex(isNumbered);

    if (first < 0 || !page.blocks.slice(first).every(isNumbered)) return false;

    const above = page.blocks.slice(0, first);

    if (above.some((block) => block.kind !== "paragraph" || HAS_CALL_RE.test(block.text))) return false;
    if (labelsOf({ ...page, kind: "notes" }, first)[0] !== String(Number(lastLabel) + 1)) return false;

    page.kind = "notes";

    return true;
}

// A long note fills the whole page, between two pages of notes.
function repairPageBetweenNotes({ page, before, after }) {
    if (page.kind !== "body" || before?.kind !== "notes" || after?.kind !== "notes") return false;
    if (page.blocks.some((block) => block.kind !== "paragraph")) return false;

    const text = page.blocks.map((block) => block.text).join("\n    ");

    if (HAS_CALL_RE.test(text)) return false;

    page.blocks = [createNoteBlock("previous", text)];

    return true;
}

// The model wrote [^previous], but the note has its own number.
function repairPrintedLabel({ page, adjustments }) {
    for (const [position, block] of page.blocks.entries()) {
        const match = block.kind === "note" ? PRINTED_LABEL_RE.exec(block.text) : null;

        if (!match) continue;

        const number = match[1];
        const following = labelsOf(page, position + 1);

        if (following.length === 0 || following[0] === String(Number(number) + 1)) {
            block.text = `[^${number}]: ${block.text.slice(match[0].length)}`;
            adjustments.push([`${number}.`, ""]);
            return true;
        }
    }

    return false;
}

// The text of a digital PDF has every word. A note without them is false.
function removeInventedNotes({ page, raw, scanned, adjustments }) {
    if (scanned) return false;

    const printed = new Set(words(joinLineHyphens(raw)));
    const isAbsent = (text) => {
        const wanted = words(markdownToText(text));
        return wanted.filter((word) => !printed.has(word)).length > wanted.length / 2;
    };

    // A page can also be an image, without any text.
    if (isAbsent(page.markdown)) return false;

    const isFalse = (block) => block.kind === "note" && isAbsent(block.text.replace(NOTE_RE, ""));
    const invented = page.blocks.filter(isFalse);

    for (const block of invented) adjustments.push([block.text, ""]);
    page.blocks = page.blocks.filter((block) => !invented.includes(block));

    return invented.length > 0;
}

// The first note has the number of the last one: it is the same note.
function repairRepeatedLabel({ page, lastLabel }) {
    const block = page.blocks[firstNote(page)];

    if (page.kind !== "notes" || block?.kind !== "note" || labelOf(block) !== lastLabel) return false;

    const text = page.blocks
        .filter((item) => item.kind !== "note")
        .map(textOf)
        .join("\n");
    const calls = [...text.matchAll(CALL_RE)].map((match) => match.slice(1).join("").normalize("NFKC"));

    if (calls.includes(lastLabel)) return false;

    block.text = block.text.replace(NOTE_RE, "[^previous]: ");

    return true;
}

function heightOf(page, block) {
    const lines = blockLines(page.lines, markdownToText(textOf(block)));

    return lines.length > 0 ? median(lines.map((line) => line.height)) : null;
}

// Compares the size of a paragraph with the note and the text before it.
function hasNoteSize(page, block, before) {
    const body = before.blocks.findLast((item) => item.kind === "paragraph" || item.kind === "quote");

    if (!body) return true;

    const size = heightOf(page, block);
    const note = heightOf(before, before.blocks.at(-1));
    const text = heightOf(before, body);

    if (size === null || note === null || text === null) return false;

    return Math.abs(size - note) <= Math.abs(size - text);
}

// On a page of notes, a paragraph below a note belongs to this note.
function repairParagraphsOfNotes({ page, before }) {
    if (page.kind !== "notes") return false;

    let isAfterNote = before?.blocks.length > 0 && isNote(before, before.blocks.at(-1));
    let note = null;
    let isChanged = false;

    page.blocks = page.blocks.flatMap((block) => {
        if (isNote(page, block)) {
            note = block;
        } else if (block.kind === "heading") {
            note = null;
            isAfterNote = false;
        } else if (["paragraph", "quote", "list"].includes(block.kind)) {
            const parts = block.paragraphs.length > 0 ? block.paragraphs : block.text.split("\n");
            const text = parts.map((part) => (block.kind === "quote" ? "> " : "") + strip(part)).join("\n    ");

            if (note) {
                note.text += `\n    ${text}`;
                isChanged = true;
                return [];
            }

            if (isAfterNote && hasNoteSize(page, block, before)) {
                note = createNoteBlock("previous", text);
                isChanged = true;
                return [note];
            }
        }

        return [block];
    });

    return isChanged;
}

const NOTE_REPAIRS = {
    "list before notes": repairListBeforeNotes,
    "last page of notes": repairLastPageOfNotes,
    "page between notes": repairPageBetweenNotes,
    "printed label": repairPrintedLabel,
    "shifted label": repairShiftedLabel,
    "invented note": removeInventedNotes,
    "repeated label": repairRepeatedLabel,
    "paragraphs of a note": repairParagraphsOfNotes,
};

// Finds the notes that the model wrote as text, and the false notes.
export function repairNotes(pages, { rawPages, scanned, report, adjustments }) {
    let lastLabel = null;

    pages.forEach((page, index) => {
        if (page.blocks.length === 0) {
            lastLabel = null;
            return;
        }

        const context = {
            page,
            before: nearPage(pages, index, -1),
            after: nearPage(pages, index, 1),
            raw: rawPages[page.number - 1],
            scanned,
            lastLabel,
            adjustments,
        };

        for (const [repair, run] of Object.entries(NOTE_REPAIRS)) {
            if (run(context)) report.repaired_notes.push({ page: page.number, repair });
        }

        const labels = labelsOf(page);
        const own = labels.findLast((label) => label !== "previous");
        lastLabel = own ?? (labels.length > 0 ? lastLabel : null);
    });
}

// --- Running titles ---

// Keeps only the letters, without their accents.
const lettersOf = (text) =>
    text
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^a-z]/gu, "");
const numbersOf = (text) =>
    new Set([...(text.match(/\d+/gu) ?? []), ...Array.from(text.matchAll(ROMAN_RE), (match) => match[0])]);

// Compares a title with a printed line. The line can also hold a page number.
function isSameTitle(text, line, scanned) {
    if (!numbersOf(text).isSubsetOf(numbersOf(line))) return false;

    const [title, printed] = [lettersOf(text), lettersOf(line)];

    return title === printed || (scanned && new SequenceMatcher(title, printed).ratio() >= 0.8);
}

// Removes the running titles that the model kept.
//
// A running title stands at the top of several pages, at the same height. The pages on
// the same side of the book often have the same one. The real heading comes before the
// running titles, so the first one always stays.
export function removeRunningTitles(pages, { title, scanned, report, adjustments }) {
    const tops = new Map(
        pages.map((page) => [
            page.number,
            printedLines(page.lines)
                .sort((a, b) => b.top - a.top)
                .slice(0, 2),
        ]),
    );
    const usual =
        new Counter(
            pages
                .filter((page) => page.kind === "body" && tops.get(page.number).length > 0)
                .map((page) => round(tops.get(page.number)[0].top)),
        ).mostCommon() ?? 0;
    const known = new Set([lettersOf(title ?? "")]);
    let previous = null;

    // Returns the height of the top lines of a page that hold this title.
    const heights = (text, number) =>
        (tops.get(number) ?? []).filter((line) => isSameTitle(text, line.text, scanned)).map((line) => line.top);
    const isPrevious = (text) =>
        previous !== null &&
        previous.letters === lettersOf(text) &&
        previous.numbers.symmetricDifference(numbersOf(text)).size === 0;

    const isRunningTitle = (page, text) => {
        const [own] = heights(text, page.number);
        const { length } = lettersOf(text);

        if (own === undefined || length < 4 || length > 80) return false;
        if (Math.abs(own - usual) <= TOP && isPrevious(text)) return true;

        const same = [-4, -2, 2, 4].filter((step) =>
            heights(text, page.number + step).some((top) => Math.abs(top - own) <= TOP),
        );

        return same.length > 0 && (known.has(lettersOf(text)) || same[0] < 0);
    };

    for (const page of pages) {
        const [block] = page.blocks;

        if (
            ["body", "notes", "bibliography"].includes(page.kind) &&
            (block?.kind === "heading" || block?.kind === "paragraph")
        ) {
            const text = stripChars(markdownToText(block.text), "# ");

            if (isRunningTitle(page, text)) {
                page.blocks.shift();
                adjustments.push([block.text, ""]);
                report.removed_running_titles.push({ page: page.number, text });
            }
        }

        for (const heading of page.blocks.filter((item) => item.kind === "heading")) {
            const text = markdownToText(heading.text);
            previous = { letters: lettersOf(text), numbers: numbersOf(text) };
            known.add(previous.letters);
        }
    }
}

// --- Quotations ---

// Returns the most common first line indent of the paragraphs.
function usualIndent(pages, margins) {
    const indents = new Counter();

    for (const page of pages) {
        const margin = margins[(page.number - 1) % 2];
        const lefts = printedLines(page.lines).map((line) => line.left - margin);

        lefts.slice(1, -1).forEach((left, index) => {
            const isAlone = Math.abs(lefts[index]) < 4 && Math.abs(lefts[index + 2]) < 4;
            if (isAlone && left >= 5 && left <= 60) indents.add(round(left));
        });
    }

    return indents.mostCommon() ?? 0;
}

const rightEdges = (pages) =>
    usualBySide(
        pages.map((page) => [page.number - 1, page]),
        (page) =>
            printedLines(page.lines)
                .filter((line) => line.text.length > 40)
                .map((line) => round(line.right)),
    );

// Tells if a set-in paragraph is a quotation, and not a centred text.
function isQuotation(lines, width) {
    if (lines.length < 2) return false;

    const [first, ...others] = lines.map((line) => line.left);
    const right = Math.max(...lines.map((line) => line.right));

    return (
        Math.max(...others) - Math.min(...others) <= 6 &&
        others[0] <= first + 4 &&
        right - Math.min(first, ...others) >= width / 2
    );
}

// Writes a set-in paragraph as a quotation.
//
// A paragraph is set in when all its lines start further than a first line indent. A
// short one shows too little: it can be a line of a list or a centred text. So it
// becomes a quotation only next to another one.
export function markQuotations(pages, { margins, report }) {
    const limit = Math.max(SET_IN, usualIndent(pages, margins) + 8);
    const edges = rightEdges(pages);
    const flow = pages.flatMap((page) => page.blocks.map((block) => ({ page, block })));
    const sideOf = (position) => (flow[position].page.number - 1) % 2;

    const linesOf = (position) => {
        const { page, block } = flow[position];
        return blockLines(printedLines(page.lines), markdownToText(textOf(block)));
    };
    // Returns how far a block starts from the body margin, in points.
    const offset = (position, lines) => Math.min(...lines.map((line) => line.left)) - margins[sideOf(position)];
    // Tells if the text ends a list item of the page before. joinPages() joins them.
    const endsList = (position, text) => {
        const before = flow[position - 1];
        return LOWER_RE.test(text) && before?.block.kind === "list" && before.page !== flow[position].page;
    };

    const waiting = new Map();

    flow.forEach(({ page, block }, position) => {
        if (page.kind !== "body" || block.kind !== "paragraph") return;

        const text = markdownToText(block.text);

        if (CAPTION_RE.test(text) || endsList(position, text)) return;

        const lines = linesOf(position);

        if (
            lines.length > 0 &&
            offset(position, lines) > limit &&
            Math.max(...lines.map((line) => line.right)) <= edges[sideOf(position)] + 10
        ) {
            waiting.set(position, lines);
        }
    });

    const isQuoteNear = (position, other) =>
        flow[other]?.block.kind === "quote" && Math.abs(flow[other].page.number - flow[position].page.number) <= 1;

    // Tells if a short paragraph belongs to the quotation next to it.
    //
    // After a quotation, a line far on the right is a signature. styleBlocks() reads it
    // later. Before a quotation, it is a title or a source.
    const joinsQuotation = (position) => {
        if (!isQuoteNear(position, position - 1)) return isQuoteNear(position, position + 1);

        const lines = linesOf(position - 1);

        if (lines.length === 0) return true;

        return offset(position, waiting.get(position)) - offset(position - 1, lines) <= SHIFT;
    };

    for (let isChanged = true; isChanged;) {
        isChanged = false;

        for (const [position, lines] of [...waiting]) {
            const { page, block } = flow[position];
            const width = edges[sideOf(position)] - margins[sideOf(position)];

            if (!isQuotation(lines, width) && !joinsQuotation(position)) continue;

            report.marked_quotations.push({ page: page.number, preview: block.text.slice(0, 80) });
            Object.assign(block, createBlock("quote", [block.text]));
            waiting.delete(position);
            isChanged = true;
        }
    }
}
