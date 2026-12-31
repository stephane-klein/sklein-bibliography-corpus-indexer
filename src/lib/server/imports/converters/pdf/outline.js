// Sets the heading levels from the bookmarks of the PDF.

import { listHeadings, parseHeading, writeHeading } from "../lib/headings.js";
import { SequenceMatcher } from "../lib/sequence-matcher.js";
import { isBlank, isLetter, splitLines, strip, withoutMarks } from "../lib/text.js";

const CHAPTER_PREFIX_RE =
    /^(?:chapitre|preface|prologue|epilogue|introduction|conclusion|avant propos|postface|partie|livre)(?: \d+| [ivxlcdm]+)?$/u;
const CHAPTER_NUMBER_RE =
    /^(?:\d+|[IVXLCDM]+|(?:chapitre|partie|livre|section|tome|volume)\s+(?:\d+|[IVXLCDM]+)|(?:premier|premi[eè]re|deuxi[eè]me|troisi[eè]me|quatri[eè]me|cinqui[eè]me|sixi[eè]me|septi[eè]me|huiti[eè]me|neuvi[eè]me|dixi[eè]me|\d+\s*(?:e|è)?me?)\s+partie)$/iu;
const MIN_SCORE = 0.88;
const MAX_LOOKAHEAD = 12;
const MAX_GROUP = 4;

const normalize = (text) =>
    withoutMarks(text.replace(/œ/giu, "oe").replace(/æ/giu, "ae"))
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, " ")
        .trim()
        .replace(/\b([ivx]+)\s+e\b/gu, "$1e");

const isChapterPrefix = (text) => CHAPTER_PREFIX_RE.test(normalize(text));
const NUMBER_WORD_RE =
    /^(?:une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|one|two|three|four|five|seven|eight|nine|ten|eleven|twelve)$/iu;

const isNumbered = (text) => CHAPTER_NUMBER_RE.test(strip(text).replace(/[.:]+$/u, ""));
// "Two", "2" or "Chapitre II": a number, and no title.
export const isChapterNumber = (text) => isNumbered(text) || NUMBER_WORD_RE.test(strip(text));

function sentenceCase(text) {
    const letters = Array.from(text.toLowerCase());
    const first = letters.findIndex(isLetter);

    if (first >= 0) letters[first] = letters[first].toUpperCase();

    return letters.join("");
}

function mergeTitles([first, ...others]) {
    if (others.length === 0) return first;

    return isChapterPrefix(first) ? `${sentenceCase(first)} - ${others.join(" ")}` : [first, ...others].join(" ");
}

function matchScore(bookmark, title) {
    if (!bookmark || !title) return 0;
    if (bookmark === title) return 1;

    const [left, right] = [bookmark.split(" "), title.split(" ")];
    const shorter = Math.min(left.length, right.length);
    const different = left.findIndex((word, index) => word !== right[index]);
    const common = different < 0 ? shorter : Math.min(different, shorter);
    let score = new SequenceMatcher(bookmark, title).ratio();

    if (common >= 3 && common / shorter >= 0.8) score = Math.max(score, 0.82 + (0.16 * common) / shorter);
    if (bookmark.startsWith(`${title} `) || title.startsWith(`${bookmark} `)) score = Math.max(score, 0.95);

    return Math.min(score, 1);
}

// Returns the group of headings that has the title of this bookmark, or null. The title
// of a chapter can stand on several headings.
function findGroup(headings, cursor, title) {
    let best = null;

    for (let start = cursor; start < Math.min(headings.length, cursor + MAX_LOOKAHEAD); start += 1) {
        for (let size = 1; size <= Math.min(MAX_GROUP, headings.length - start); size += 1) {
            const group = headings.slice(start, start + size);
            const text = group
                .map((heading) => normalize(heading.text))
                .filter(Boolean)
                .join(" ");
            const score = matchScore(title, text);

            if (score >= MIN_SCORE && score > (best?.score ?? 0)) best = { start, size, score };
        }
    }

    return best;
}

// Returns { markdown, report }. bookmarks is a list of { level, title }.
export function applyOutline(markdown, bookmarks) {
    const lines = splitLines(markdown);
    const headings = listHeadings(lines);
    const title = headings[0]?.level === 1 ? headings.shift() : null;
    const report = {
        outline_entries: bookmarks.length,
        matched_count: 0,
        merged_groups: 0,
        matched_groups: [],
        unmatched_bookmarks: [],
        book_title: title?.text ?? null,
    };

    if (bookmarks.length === 0) return { markdown, report };

    const removed = new Set();
    const matched = new Set();
    let cursor = 0;

    for (const bookmark of bookmarks) {
        const found = findGroup(headings, cursor, normalize(bookmark.title));

        if (!found) {
            report.unmatched_bookmarks.push({ bookmark_level: bookmark.level, title: bookmark.title });
            continue;
        }

        const { start } = found;
        let end = start + found.size;
        if (isChapterPrefix(headings[start].text) && headings[end]?.text.startsWith("(")) end += 1;

        const group = headings.slice(start, end);
        const titles = group.map((heading) => heading.text);
        const level = Math.min(6, 2 + bookmark.level);
        const mergedTitle = mergeTitles(titles);

        report.matched_groups.push({
            bookmark_level: bookmark.level,
            bookmark_title: bookmark.title,
            markdown_titles: titles,
            heading_level: level,
            merged_title: mergedTitle,
        });
        Object.assign(group[0], { level, text: mergedTitle });
        matched.add(group[0]);

        for (const heading of group.slice(1)) {
            removed.add(heading.line);
            matched.add(heading);
            // Removes one empty line too.
            if (heading.line + 1 < lines.length && isBlank(lines[heading.line + 1])) removed.add(heading.line + 1);
            else if (isBlank(lines[heading.line - 1])) removed.add(heading.line - 1);
        }

        cursor = end;
    }

    report.matched_count = report.matched_groups.length;
    report.merged_groups = report.matched_groups.filter((group) => group.markdown_titles.length > 1).length;

    // A heading without bookmark goes one level under the heading above it.
    let current = null;

    for (const heading of headings.filter((item) => !removed.has(item.line))) {
        if (matched.has(heading)) current = heading.level;
        else heading.level = current === null ? 2 : Math.min(6, current + 1);

        lines[heading.line] = writeHeading(heading.level, heading.text);
    }

    return {
        markdown: `${lines.filter((_, index) => !removed.has(index)).join("\n")}\n`,
        report,
    };
}

// Writes "II" and "La monnaie" as one heading: "II - La monnaie".
export function mergeChapterNumbers(markdown, matchedGroups = []) {
    const titles = new Map();

    for (const {
        markdown_titles: [first, ...others],
        merged_title: merged,
        heading_level: level,
    } of matchedGroups) {
        if (others.length === 0 || !isNumbered(first) || merged.startsWith(`${first} - `)) continue;
        if (merged.toLowerCase().startsWith(first.toLowerCase())) {
            titles.set(merged, writeHeading(level, `${first} - ${merged.slice(first.length).trimStart()}`));
        }
    }

    const lines = splitLines(markdown);
    const result = [];

    for (let index = 0; index < lines.length; index += 1) {
        const heading = parseHeading(lines[index]);

        if (heading && titles.has(heading.text)) {
            result.push(titles.get(heading.text));
            continue;
        }

        if (heading && isNumbered(heading.text)) {
            const ahead = lines.findIndex((line, position) => position > index && !isBlank(line));
            const next = parseHeading(lines[ahead]);

            if (next) {
                result.push(writeHeading(next.level, `${heading.text} - ${next.text}`));
                index = ahead;
                continue;
            }
        }

        result.push(lines[index]);
    }

    return `${result.join("\n")}\n`;
}
