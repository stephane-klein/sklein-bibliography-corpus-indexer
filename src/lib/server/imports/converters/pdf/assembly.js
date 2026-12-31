// Assembles the transcribed pages into one Markdown document.
//
// The pages come first in reading order, then the notes. No model call.

import { Counter } from "../lib/counter.js";
import { ConversionError } from "../lib/errors.js";
import { roundTo } from "../lib/numbers.js";
import { encodePng } from "../lib/png.js";
import { splitLines, strip, withoutMarks } from "../lib/text.js";
import { isQuote, isSeparatorLine, mergeQuotes, renderBlocks, splitBlocks } from "./blocks.js";
import { cutFigure, figureBoxes } from "./figures.js";
import { joinPages } from "./join-pages.js";
import { blockOffset, bodyMargins, bookWords, findBlock } from "./lines.js";
import { collectNotes, linkNotes, removeNotesHeadings, renderNotes } from "./notes.js";
import { FIGURE_MARK, countWords, markdownToText, words } from "./page-text.js";
import { markQuotations, removeRunningTitles, repairNotes } from "./repair.js";
import {
    escapeDollars,
    isSignature,
    plainOrdinals,
    signatureLine,
    styleHeading,
    styleQuoteTitle,
    wordForms,
} from "./style.js";

const GUARDED_KINDS = ["cover", "copyright", "advertisement"];
const REMOVED_KINDS = ["toc", "index", "blank"];
const FIGURE_LINE = `![${FIGURE_MARK}`;
const SMALL_SIGNS_RE = /[⁰¹²³⁴⁵⁶⁷⁸⁹ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ]/gu;

function isBackToToc(line) {
    const text = strip(line)
        .replace(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
        .replace(/[*_`]/gu, "")
        .replace(/^[\s[\]]+|[\s[\].,;:!?]+$/gu, "");

    return text.toLowerCase() === "retour à la table des matières";
}

// Removes the pages that are not part of the author's text.
function filterPages(pages, { report, adjustments }) {
    const isLong = (page) => page.kind === "body" && countWords(page.markdown) > 150;
    const firstLong = pages.findIndex(isLong);
    const lastLong = pages.findLastIndex(isLong);

    return pages.filter((page, index) => {
        const isOutside = firstLong < 0 || index < firstLong || index > lastLong;
        const isText = ["cover", "blank"].includes(page.kind) && countWords(page.markdown) > 100;
        const isRemoved =
            !isText && (REMOVED_KINDS.includes(page.kind) || (GUARDED_KINDS.includes(page.kind) && isOutside));

        if (isRemoved) {
            report.removed_pages.push({
                page: page.number,
                kind: page.kind,
                preview: page.markdown.slice(0, 80),
            });
            return false;
        }

        const lines = page.markdown.split("\n");
        const links = lines.filter(isBackToToc);

        page.markdown = lines.filter((line) => !isBackToToc(line)).join("\n");
        report.removed_nav_lines += links.length;
        for (const line of links) adjustments.push([line, ""]);

        return true;
    });
}

// Cuts the figures of one page and gives them a name.
function replaceFigures(page, pdf, images, report) {
    const parts = page.markdown.split(FIGURE_LINE);

    if (parts.length === 1) return;

    const names = pdf.withPage(page.number - 1, (pdfPage) => {
        const number = String(page.number).padStart(4, "0");
        const boxes = figureBoxes(pdfPage, page.markdown);

        if (boxes.length === parts.length - 1) {
            return boxes.map((box, index) => {
                const name = `page-${number}-${index + 1}.png`;
                images.set(name, encodePng(cutFigure(pdfPage, box)));
                return name;
            });
        }

        const name = `page-${number}.png`;
        images.set(name, encodePng(cutFigure(pdfPage)));
        report.full_page_figures.push(page.number);

        return Array(parts.length - 1).fill(name);
    });

    page.markdown = parts.reduce((text, part, index) => `${text}![](images/${names[index - 1]})${part}`);
}

// Finds the signature of each quote: its last paragraph, or the paragraph after it.
function signQuotes(blocks, lines) {
    const isSigned = (text, before) => isSignature(lines, markdownToText(text), markdownToText(before));

    for (let index = 0; index < blocks.length; index += 1) {
        const { kind, paragraphs } = blocks[index];

        if (kind !== "quote") continue;

        for (;;) {
            if (paragraphs.length >= 2 && isSigned(paragraphs.at(-1), paragraphs.at(-2))) {
                paragraphs.push(signatureLine(paragraphs.pop()));
            }

            const next = blocks[index + 1];

            if (next?.kind !== "paragraph") break;

            const isAlreadySigned = paragraphs.at(-1)?.startsWith("-- ") && paragraphs.length >= 2;
            if (!isSigned(next.text, paragraphs.at(isAlreadySigned ? -2 : -1) ?? "")) break;

            paragraphs.push(signatureLine(next.text));
            blocks.splice(index + 1, 1);
        }
    }
}

// Writes headings, separators, signatures, quotes and ordinals.
function styleBlocks(pages, notes, { rawPages, report }) {
    const forms = wordForms(rawPages);

    for (const page of pages) {
        for (const block of page.blocks) {
            if (block.kind === "heading") block.text = styleHeading(block.text, forms);
            else if (isQuote(block)) block.paragraphs = block.paragraphs.map((text) => styleQuoteTitle(text, forms));
        }

        signQuotes(page.blocks, page.lines);

        const separators = page.blocks.filter((block) => block.kind === "separator");
        for (const block of separators) block.text = "---";
        if (separators.length === 0 && splitLines(rawPages[page.number - 1]).some(isSeparatorLine)) {
            report.missing_separators.push(page.number);
        }

        page.blocks = mergeQuotes(page.blocks);

        for (const block of page.blocks) {
            if (isQuote(block)) block.paragraphs = block.paragraphs.map(plainOrdinals);
            else if (block.kind !== "figure") block.text = plainOrdinals(block.text);
        }
    }

    for (const note of notes) note.paragraphs = note.paragraphs.map(plainOrdinals);
}

function findIndentedParagraphs(pages, { margins, report }) {
    for (const page of pages) {
        for (const block of page.blocks.filter((item) => item.kind === "paragraph")) {
            const text = strip(markdownToText(block.text));
            const offset =
                findBlock(page.lines, text).length >= 2
                    ? blockOffset(page.lines, text, margins[(page.number - 1) % 2])
                    : null;

            if (offset !== null && offset > 8) {
                report.indented_paragraphs.push({
                    page: page.number,
                    offset: roundTo(offset, 1),
                    preview: block.text.slice(0, 160),
                });
            }
        }
    }
}

const listHeadings = (pages) =>
    pages.flatMap((page) =>
        page.blocks
            .filter((block) => block.kind === "heading")
            .flatMap((block) => {
                const heading = /^(#{1,6})\s+(.*)$/u.exec(strip(block.text));
                return heading ? { page: page.number, level: heading[1].length, text: strip(heading[2]) } : [];
            }),
    );

// Writes each $$ formula on one line, and \$ for the amounts in dollars.
export const styleDollars = (markdown) =>
    escapeDollars(
        markdown.replace(/\$\$(.+?)\$\$/gsu, (match, inner) =>
            inner.includes("\n") ? `$$${strip(inner.replace(/\s*\n\s*/gu, " "))}$$` : match,
        ),
    );

function countTokens(markdown) {
    const text = plainOrdinals(markdown)
        .replace(/\[\^[^\]]+\]:?/gu, " ")
        .replace(/<sup>[^<]*<\/sup>/gu, " ")
        .replace(SMALL_SIGNS_RE, "");

    return new Counter(words(withoutMarks(markdownToText(text).toLowerCase())));
}

// Checks that no word is lost or added without a known reason.
function checkWords(pages, markdown, adjustments) {
    const source = new Counter();

    for (const page of pages) source.addAll(countTokens(page.sourceMarkdown));
    for (const [before, after] of adjustments) {
        source.subtractAll(countTokens(before));
        source.addAll(countTokens(after));
    }

    const final = countTokens(markdown);
    const missing = source.minus(final);
    const added = final.minus(source);

    if (missing.size > 0 || added.size > 0) {
        throw new ConversionError(
            `Word check failed: missing=${JSON.stringify(missing.toObject())} added=${JSON.stringify(added.toObject())}`,
        );
    }

    return { pages: source.total(), book: final.total() };
}

const createReport = () => ({
    removed_pages: [],
    removed_nav_lines: 0,
    full_page_figures: [],
    missing_separators: [],
    unmatched_calls: [],
    unmatched_superscripts: [],
    orphan_notes: [],
    removed_notes_headings: [],
    missing_offsets: [],
    extended_quotes: [],
    extended_callouts: [],
    pages_joined: [],
    previous_without_note: [],
    callout_pages: [],
    note_pairs: [],
    indented_paragraphs: [],
    headings: [],
    repaired_notes: [],
    removed_running_titles: [],
    marked_quotations: [],
});

// Assembles page records. Returns { markdown, images, report }.
//
// records is a list of { page, kind, markdown }. rawPages is the text of every page of
// the PDF. bookLines gives the printed lines of every page. pdf is needed only when a
// page has a figure. scanned tells that rawPages comes from OCR.
export function assemblePages(records, { rawPages, bookLines = [], margins, pdf, title, scanned = false } = {}) {
    const ordered = [...records].sort((a, b) => a.page - b.page);
    const report = createReport();
    const adjustments = [];
    const images = new Map();
    const texts = Array.from({ length: ordered.at(-1)?.page ?? 0 }, (_, index) => rawPages?.[index] ?? "");
    const context = {
        rawPages: texts,
        counts: bookWords(texts),
        margins: margins ?? bodyMargins(bookLines),
        title,
        scanned,
        report,
        adjustments,
    };
    const pages = filterPages(
        ordered.map((record) => ({
            number: record.page,
            kind: record.kind || "body",
            markdown: record.markdown || "",
            sourceMarkdown: record.markdown || "",
            lines: bookLines[record.page - 1] ?? [],
        })),
        context,
    );

    for (const page of pages) {
        if (pdf) replaceFigures(page, pdf, images, report);
        page.blocks = splitBlocks(page.markdown, { ...context, lines: page.lines });
    }

    repairNotes(pages, context);
    const notes = collectNotes(pages, context);
    removeRunningTitles(pages, context);
    markQuotations(pages, context);
    linkNotes(pages, notes, report);
    removeNotesHeadings(pages, context);
    styleBlocks(pages, notes, context);
    report.callout_pages = pages
        .filter((page) => page.blocks.some((block) => block.kind === "callout"))
        .map((page) => page.number);
    findIndentedParagraphs(pages, context);
    report.headings = listHeadings(pages);

    const parts = [renderBlocks(joinPages(pages, context)), renderNotes(notes)].filter(Boolean);
    const markdown = `${strip(styleDollars(parts.join("\n\n")))}\n`;

    report.words = checkWords(pages, markdown, adjustments);
    report.kept_pages = pages.map((page) => page.number);

    return { markdown, images, report };
}
