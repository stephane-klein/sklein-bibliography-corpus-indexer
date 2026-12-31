// Finds the heading levels of a book without usable bookmarks. One model call reads
// the table of contents of the book.

import { listHeadings, writeHeading } from "../lib/headings.js";
import { splitLines, strip } from "../lib/text.js";
import { HEADINGS_PROMPT } from "./prompts.js";

const MAX_TOKENS = 6000;

// Returns the headings of the book, without its title.
function bookHeadings(lines) {
    const headings = listHeadings(lines);
    const title = headings.findIndex((heading) => heading.level === 1);

    return headings.filter((_, index) => index !== title).map((heading, id) => ({ id, ...heading }));
}

const normalize = (text) => strip(text.replace(/\s+/gu, " ")).toLowerCase();

// Adds the page of each heading. source comes from the assembly report. The outline can
// merge several headings of the pages into one.
function withPages(headings, source) {
    let position = 0;

    return headings.map((heading) => {
        const wanted = normalize(heading.text);
        const isGroup = (size) => {
            const [first, ...others] = source.slice(position, position + size).map((item) => item.text);
            return [`${first} - ${others.join(" ")}`, [first, ...others].join(" ")].map(normalize).includes(wanted);
        };
        const left = source.length - position;
        const size = [1, 2, 3, 4].find((count) => count <= left && isGroup(count));
        const found = size
            ? position + size - 1
            : source.findIndex((item, index) => index >= position && normalize(item.text) === wanted);

        if (found >= 0) position = found + 1;

        return { ...heading, page: source[found >= 0 ? found : Math.min(position, source.length - 1)]?.page ?? 0 };
    });
}

// Returns the levels by heading id. Throws when the answer is not usable.
export function checkLevels(levels, headings) {
    const clean = headings.map(({ id }) => {
        const level = levels?.[id];

        if (!Number.isInteger(level) || level < 0) throw new Error(`invalid level for heading ${id}: ${level}`);

        // Markdown has six levels. A deeper heading gets the last one.
        return Math.min(level, 6);
    });
    const removed = clean.filter((level) => level === 0).length;

    if (removed > headings.length / 5) throw new Error(`too many level 0: ${removed}/${headings.length}`);

    return clean;
}

// Replaces the heading levels. The level 0 gives a paragraph.
export function applyLevels(markdown, levels) {
    const lines = splitLines(markdown);

    for (const { id, line, text } of bookHeadings(lines)) {
        lines[line] = levels[id] === 0 ? text : writeHeading(levels[id], text);
    }

    return `${lines.join("\n")}\n`;
}

const tableOfContents = (records) =>
    records
        .filter((record) => record.kind === "toc")
        .map((record) => strip(record.markdown))
        .filter(Boolean)
        .join("\n\n");

// Returns { markdown, report }. Keeps the Markdown when the model gives no usable answer.
export async function findHeadingLevels(markdown, { records, sourceHeadings, llm, cache }) {
    const headings = withPages(bookHeadings(splitLines(markdown)), sourceHeadings).map(({ id, page, level, text }) => ({
        id,
        page,
        level,
        text,
    }));

    if (headings.length === 0) return { markdown, report: { applied: false, error: "no headings" } };

    const cached = await cache.get("heading-levels");
    const isSame =
        cached?.applied &&
        cached.model === llm.model &&
        cached.reasoning_effort === llm.reasoning_effort &&
        cached.headings.length === headings.length &&
        cached.headings.every(({ text }, index) => text === headings[index].text);

    if (isSame) return { markdown: applyLevels(markdown, checkLevels(cached.levels, headings)), report: cached };

    const answer = await llm.askJson({
        system: HEADINGS_PROMPT,
        user: { table_of_contents: tableOfContents(records), headings },
        maxTokens: MAX_TOKENS,
    });
    const report = {
        applied: false,
        headings,
        levels: {},
        model: llm.model,
        reasoning_effort: llm.reasoning_effort,
        cost_usd: answer.cost,
    };

    try {
        const levels = checkLevels(answer.data?.levels, headings);
        Object.assign(report, { applied: true, levels: { ...levels } });
    } catch (error) {
        return { markdown, report: { ...report, error: error.message } };
    }

    await cache.set("heading-levels", report);

    return { markdown: applyLevels(markdown, report.levels), report };
}
