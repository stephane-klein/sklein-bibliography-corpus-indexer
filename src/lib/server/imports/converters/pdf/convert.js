// Converts a PDF book to Markdown, with one vision model call per page.
//
// This file does not know the disk or the command line. It receives a cache and tells
// each finished page, so another program can store and show them its own way.

import { shiftHeadings } from "../lib/headings.js";
import { range, roundTo } from "../lib/numbers.js";
import { applyFrenchTypography, isFrench } from "../lib/typography.js";
import { frontmatter } from "../lib/yaml.js";
import { assemblePages } from "./assembly.js";
import { findHeadingLevels } from "./heading-levels.js";
import { findMetadata } from "./metadata.js";
import { applyOutline, mergeChapterNumbers } from "./outline.js";
import { withPdf } from "./pdfium.js";
import { splitBook } from "./sections.js";
import { readBook, transcribePages } from "./transcribe.js";

const noCache = { get: async () => undefined, set: async () => {} };

// Compares the notes with the links of the PDF, when it has links.
function checkNoteLinks(notePairs, links) {
    const problems = links.filter(
        (link) =>
            !notePairs.some(
                (pair) =>
                    pair.call_page === link.page && pair.number === link.number && pair.note_page === link.note_page,
            ),
    );

    return { linked_total: links.length, right: links.length - problems.length, problems };
}

const sumCosts = (records) => records.reduce((sum, record) => sum + (record.cost_usd ?? 0), 0);

// Assembles transcribed pages. It can ask the model for the metadata and for the heading
// levels, when they are not in the cache.
async function assembleBook(book, records, { fileName, llm, cache }) {
    const { metadata, cost_usd: metadataCost = 0 } = await findMetadata(records, { fileName, llm, cache });
    const { title } = metadata;
    // The figures come from the images of the pages.
    const assembled = await withPdf(book.bytes, (pdf) => assemblePages(records, { ...book, pdf, title }));
    const { report } = assembled;
    const typography = isFrench(metadata.language) ? applyFrenchTypography : (text) => text;
    const outline = applyOutline(`# ${title}\n\n${shiftHeadings(assembled.markdown)}\n`, book.bookmarks);
    const hasOutline =
        outline.report.outline_entries > 0 && outline.report.matched_count >= outline.report.outline_entries / 2;
    let markdown = typography(
        hasOutline
            ? mergeChapterNumbers(outline.markdown, outline.report.matched_groups)
            : mergeChapterNumbers(`# ${title}\n\n${shiftHeadings(assembled.markdown)}\n`),
    );
    let levels = { applied: false, reason: "outline kept" };

    if (!hasOutline) {
        ({ markdown, report: levels } = await findHeadingLevels(markdown, {
            records,
            sourceHeadings: report.headings,
            llm,
            cache,
        }));
    }

    const titleLine = markdown.slice(0, markdown.indexOf("\n"));
    const { sections, report: sectionsReport } = splitBook(markdown.slice(titleLine.length), {
        title: titleLine.slice(2),
        headings: report.headings,
        notePairs: report.note_pairs,
    });
    const { note_pairs: notePairs, headings: _, ...details } = report;

    return {
        metadata,
        markdown: `${frontmatter(metadata)}\n\n${markdown}`,
        sections,
        images: assembled.images,
        report: {
            book: fileName,
            title,
            metadata,
            pages: { transcribed: records.length, kept: report.kept_pages.length },
            suspect_pages: records
                .filter((record) => record.suspects?.length > 0)
                .map(({ page, suspects }) => ({ page, suspects })),
            structure_problems: records
                .filter((record) => record.structure?.length > 0)
                .map(({ page, structure }) => ({ page, problems: structure })),
            note_links: checkNoteLinks(notePairs, book.links),
            ...details,
            outline: { ...outline.report, kept: hasOutline },
            heading_levels: levels,
            ...sectionsReport,
            estimated_cost_usd: roundTo(sumCosts(records) + metadataCost + (levels.cost_usd ?? 0), 6),
        },
    };
}

// cache has two async functions: get(key) and set(key, value). A value is a plain object.
// pages is a list of page numbers, to convert only a part of the book. checkpoint() runs
// between two parts of the work, and it can throw to stop it.
export async function convertPdf(
    bytes,
    { fileName, llm, cache = noCache, onProgress = () => {}, checkpoint = async () => {}, workers, pages },
) {
    const book = await readBook(bytes, { checkpoint });
    const wanted = pages ?? range(1, book.pageCount + 1);
    const records = await transcribePages(book, wanted, { llm, cache, onProgress, checkpoint, workers });

    await checkpoint();
    onProgress({ stage: "assembly" });

    return await assembleBook(book, records, { fileName, llm, cache });
}
