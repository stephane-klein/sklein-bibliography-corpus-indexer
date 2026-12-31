// Joins what a page break cuts: paragraphs, quotes, callouts, tables and lists.

import { strip, stripChars } from "../lib/text.js";
import { CAPTION_RE, blockToText, createBlock, hasSignature, isQuote, mergeQuotes } from "./blocks.js";
import { LOWERCASE_START_RE, blockOffset, continuesQuotation, isSameParagraph, joinTexts } from "./lines.js";
import { FINAL_MARK_RE } from "./notes.js";
import { markdownToText } from "./page-text.js";
import { TABLE_SEPARATOR_RE } from "./style.js";

const cellsOf = (row) => stripChars(strip(row), "|").split("|").map(strip);
const filledCells = (row) =>
    cellsOf(row)
        .filter(Boolean)
        .map((cell) => cell.toLowerCase());
const hasSeparator = (rows) => rows.length > 1 && TABLE_SEPARATOR_RE.test(strip(rows[1]));
const countColumns = (rows) => cellsOf(rows[hasSeparator(rows) ? 1 : 0]).length;

function endsSentence(block) {
    if (isQuote(block) && block.paragraphs.length === 0) return true;

    const text = isQuote(block) ? block.paragraphs.at(-1) : block.text;
    const lastLine = block.kind === "list" ? text.split("\n").findLast((line) => strip(line)) : text;

    return FINAL_MARK_RE.test(strip(markdownToText(lastLine)));
}

class PageJoin {
    constructor(left, right, { counts, margins, report, adjustments }) {
        this.left = left;
        this.right = right;
        this.last = left.blocks.at(-1);
        this.first = right.blocks[0];
        this.leftMargin = margins[(left.number - 1) % 2];
        this.rightMargin = margins[(right.number - 1) % 2];
        this.counts = counts;
        this.report = report;
        this.adjustments = adjustments;
    }

    get place() {
        return { from: this.left.number, to: this.right.number };
    }

    joinTexts(end, start) {
        const joined = joinTexts(end, start, this.counts);
        this.adjustments.push([`${end}\n${start}`, joined]);
        return joined;
    }

    isSameParagraph(end, start) {
        return isSameParagraph(this.left.lines, markdownToText(end), this.right.lines, markdownToText(start));
    }

    // Returns how far the last quote stands from the body margin, or null.
    get quoteOffset() {
        const read = (text) => blockOffset(this.left.lines, text, this.leftMargin);
        const last = this.last.paragraphs.at(-1);
        const offset = (last === undefined ? null : read(markdownToText(last))) ?? read(blockToText(this.last));

        if (offset === null) this.report.missing_offsets.push(this.left.number);

        return offset;
    }

    continues(text, quoteOffset) {
        return quoteOffset !== null && continuesQuotation(this.right.lines, text, this.rightMargin, quoteOffset);
    }

    // Takes the next paragraphs of the right page while they continue the quotation.
    takeParagraphs(position, quoteOffset) {
        const { blocks } = this.right;
        const taken = [];

        while (
            blocks[position]?.kind === "paragraph" &&
            this.continues(markdownToText(blocks[position].text), quoteOffset)
        ) {
            taken.push(blocks.splice(position, 1)[0].text);
        }

        return taken;
    }

    // Moves the last paragraph of the quote to the right page, when the page cuts it.
    // Returns the start of the quote on the right page, or null.
    moveCutParagraph(start) {
        const end = this.last.paragraphs.at(-1);

        if (end === undefined || !this.isSameParagraph(end, start)) return null;

        this.last.paragraphs.pop();
        if (this.last.paragraphs.length === 0) this.left.blocks.pop();

        return this.joinTexts(end, start);
    }

    // Adds a text at the end of a block of the left page.
    append(block, text) {
        if (isQuote(block)) {
            const end = block.paragraphs.pop();
            block.paragraphs.push(end === undefined ? text : this.joinTexts(end, text));
        } else if (block.kind === "paragraph") {
            block.text = this.joinTexts(block.text, text);
        } else if (block.kind === "list") {
            const lines = block.text.split("\n");
            lines.push(this.joinTexts(lines.pop(), text));
            block.text = lines.join("\n");
        }
    }

    record(kind) {
        this.report.pages_joined.push({ ...this.place, kind });
        return true;
    }

    joinQuote() {
        const { first, right } = this;

        if (this.last.kind !== "quote") return false;

        const { quoteOffset } = this;

        if (first.kind === "paragraph") {
            const taken = this.takeParagraphs(0, quoteOffset);

            if (taken.length === 0) return false;

            taken[0] = this.moveCutParagraph(taken[0]) ?? taken[0];
            right.blocks.unshift(createBlock("quote", taken));
            this.report.extended_quotes.push(this.place);

            return true;
        }

        if (first.kind !== "quote" || first.paragraphs.length === 0) return false;

        const joined = this.moveCutParagraph(first.paragraphs[0]);
        const taken = this.takeParagraphs(1, quoteOffset);

        if (joined !== null) first.paragraphs[0] = joined;
        first.paragraphs.push(...taken);
        if (joined !== null || taken.length > 0) this.report.extended_quotes.push(this.place);

        return true;
    }

    joinCallout() {
        const { first, right } = this;

        if (this.last.kind !== "callout" || !["paragraph", "quote", "callout"].includes(first.kind)) return false;

        const { quoteOffset } = this;

        if (quoteOffset === null) return false;

        if (first.kind === "callout") {
            first.paragraphs.push(...this.takeParagraphs(1, quoteOffset));
        } else {
            if (!this.continues(blockToText(first), quoteOffset)) return false;

            const quoted = first.kind === "quote" ? right.blocks.shift().paragraphs : [];
            right.blocks.unshift(createBlock("callout", [...quoted, ...this.takeParagraphs(0, quoteOffset)]));
        }

        if (!this.report.callout_pages.includes(right.number)) this.report.callout_pages.push(right.number);
        this.report.extended_callouts.push(this.place);

        return true;
    }

    joinParagraph() {
        const { first, last } = this;

        if (last.kind !== "paragraph" || first.kind !== "paragraph") return false;
        if (!this.isSameParagraph(last.text, first.text)) return false;

        first.text = this.joinTexts(last.text, first.text);
        this.left.blocks.pop();

        return this.record("paragraph");
    }

    joinTable() {
        const { first, last } = this;

        if (last.kind !== "table" || first.kind !== "table") return false;

        const above = last.text.split("\n");
        const below = first.text.split("\n");

        if (countColumns(above) !== countColumns(below)) return false;

        const [header] = below;
        const rows = below.slice(hasSeparator(below) ? 2 : 1);
        const cells = filledCells(header);

        if (cells.length > 0) {
            const isRepeated = cells.join("|") === filledCells(above[0]).join("|");
            if (isRepeated) this.adjustments.push([header, ""]);
            else rows.unshift(header);
        }

        first.text = [...above, ...rows].join("\n");
        this.left.blocks.pop();

        return this.record("table");
    }

    joinList() {
        const { first, last } = this;

        if (last.kind !== "list" || first.kind !== "paragraph") return false;
        if (!LOWERCASE_START_RE.test(markdownToText(first.text).trimStart())) return false;

        this.append(last, first.text);
        this.right.blocks.shift();

        return this.record("list");
    }

    // A figure, with or without a caption, ends the left page and cuts a sentence.
    joinAroundLastFigure() {
        const { first, last } = this;
        const { blocks } = this.left;
        const hasCaption = last.kind === "paragraph" && blocks.at(-2)?.kind === "figure";

        if (last.kind !== "figure" && !hasCaption) return false;

        const before = blocks.at(hasCaption ? -3 : -2);

        if (!before || endsSentence(before)) return false;

        if (first.kind === "paragraph") {
            this.append(before, first.text);
            this.right.blocks.shift();
            return this.record("figure");
        }

        if (first.kind === "quote" && first.paragraphs.length > 0) {
            this.append(before, first.paragraphs.shift());
            if (first.paragraphs.length === 0) this.right.blocks.shift();
            return this.record("figure");
        }

        return false;
    }

    // A figure, with or without a caption, starts the right page and cuts a sentence.
    joinAroundFirstFigure() {
        const { blocks } = this.right;

        if (this.first.kind !== "figure" || endsSentence(this.last)) return false;

        const isCaption = blocks[1]?.kind === "paragraph" && CAPTION_RE.test(strip(markdownToText(blocks[1].text)));
        const position = isCaption ? 2 : 1;

        if (blocks[position]?.kind !== "paragraph") return false;

        this.append(this.last, blocks.splice(position, 1)[0].text);

        return this.record("figure");
    }

    run() {
        return (
            this.joinQuote() ||
            this.joinCallout() ||
            this.joinParagraph() ||
            this.joinTable() ||
            this.joinList() ||
            this.joinAroundLastFigure() ||
            this.joinAroundFirstFigure()
        );
    }
}

// Returns the blocks of the whole book.
export function joinPages(pages, context) {
    const filled = pages.filter((page) => page.blocks.length > 0 || page.markdown);

    for (let index = 1; index < filled.length; index += 1) {
        const [left, right] = [filled[index - 1], filled[index]];

        if (left.blocks.length === 0 || right.blocks.length === 0 || hasSignature(left.blocks.at(-1))) continue;

        new PageJoin(left, right, context).run();
    }

    return mergeQuotes(filled.flatMap((page) => page.blocks));
}
