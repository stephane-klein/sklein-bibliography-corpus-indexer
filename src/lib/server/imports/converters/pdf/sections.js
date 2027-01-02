// Cuts an assembled book into sections, one Markdown text per section.
//
// Each section must be readable alone. So it holds the notes that it calls, and their
// numbers start at 1. No model call.

import { Counter } from "../lib/counter.js";
import { parseHeading, writeHeading } from "../lib/headings.js";
import { WORD_CHAR, WORD_EDGE, WORD_START, isBlank, isDigits, strip } from "../lib/text.js";
import { compareWordCounts } from "../lib/word-check.js";
import { isChapterNumber } from "./outline.js";
import { countWords, markdownToText, words } from "./page-text.js";

const MAX_WORDS = 15000;
const CALL_RE = /\[\^([^\]\s]+)\](?!:)/gu;
const NOTE_RE = /^\[\^([^\]\s]+)\]:\s*/u;
const ORPHAN_RE = /^p(\d+)-(.+)$/u;
const OP_CIT_RE = new RegExp(`${WORD_START}(?:op|loc)\\.\\s*cit${WORD_EDGE}`, "iu");
const NAME_RE = new RegExp(`${WORD_START}[A-ZÀ-Þ](?:${WORD_CHAR}|[’'-]){3,}`, "gu");
const NOT_NAMES = new Set(["Voir", "Pour", "Dans", "Selon", "Comme", "From", "With"]);

const callsOf = (text) => [...text.matchAll(CALL_RE)].map((match) => match[1]);
const plainTitle = (title) => strip(markdownToText(title.replace(CALL_RE, "")));
const countLines = (lines) => countWords(lines.join("\n"));

// Separates the text of the book from its notes. notes is a Map: label -> text.
function splitNotes(body, problems) {
    const lines = body.split("\n");
    const first = lines.findIndex((line) => NOTE_RE.test(line));
    const notes = new Map();
    let label = null;

    if (first < 0) return { lines, notes };

    for (const line of lines.slice(first)) {
        const start = NOTE_RE.exec(line);

        if (start) {
            [, label] = start;

            // Two notes with the same number: the second one follows the first one.
            if (notes.has(label)) {
                problems.push(`Note ${label} is written twice`);
                notes.set(label, `${notes.get(label)}\n\n    ${line.slice(start[0].length)}`);
            } else {
                notes.set(label, line);
            }
        } else if (isBlank(line) || line.startsWith("    ")) {
            notes.set(label, `${notes.get(label)}\n${line}`);
        } else {
            problems.push(`Text after the notes: ${line.slice(0, 60)}`);
            notes.set(label, `${notes.get(label)}\n    ${line}`);
        }
    }

    for (const [key, text] of notes) notes.set(key, strip(text));

    return { lines: lines.slice(0, first), notes };
}

// Each note has one call. Another call becomes a raised number.
function dropExtraCalls(lines, notes, problems) {
    const called = new Set();

    return lines.map((line) =>
        line.replace(CALL_RE, (call, label) => {
            if (notes.has(label) && !called.has(label)) {
                called.add(label);
                return call;
            }

            problems.push(`Note ${label} is ${notes.has(label) ? "called twice" : "missing"}`);
            return `<sup>${label}</sup>`;
        }),
    );
}

// Cuts before each heading of this level.
function cutAt(lines, level) {
    const parts = [[]];

    for (const line of lines) {
        if (parseHeading(line)?.level === level) parts.push([]);
        parts.at(-1).push(line);
    }

    return parts.filter((part) => part.some((line) => !isBlank(line)));
}

// Cuts at each `##`. Cuts a very long section at each `###` too.
export function cutSections(lines, bookTitle, maxWords = MAX_WORDS) {
    const sections = [];
    const chapters = cutAt(lines, 2);
    let waiting = [];

    chapters.forEach((chapter, chapterIndex) => {
        const isLast = chapterIndex === chapters.length - 1;
        const pieces = countLines(chapter) > maxWords ? cutAt(chapter, 3) : [chapter];
        let parent;

        pieces.forEach((piece, index) => {
            const heading = parseHeading(piece[0]);
            const text = heading ? piece.slice(1) : piece;
            const isEmpty = heading && text.every(isBlank);
            const isLastPiece = index === pieces.length - 1;
            // A heading without text joins the next one: "Foundation 1 - The title". But the
            // title of a long chapter stays above its parts, when it is not a number alone.
            const isChapterTitle = index === 0 && !isLastPiece && !isChapterNumber(heading?.text ?? "");
            const waits = !isChapterTitle && !(isLast && isLastPiece);

            if (isEmpty && waits) {
                waiting.push(heading.text);
                return;
            }

            // The title of the section is its only heading of level 1.
            const shift = (heading?.level ?? 2) - 1;
            const title = [...waiting, heading?.text ?? bookTitle].join(" - ");

            sections.push({
                title,
                parent,
                lines: text.map((line) => {
                    const inner = parseHeading(line);
                    return inner ? writeHeading(Math.max(1, inner.level - shift), inner.text) : line;
                }),
                notes: [],
            });
            parent ??= plainTitle(title);
            waiting = [];
        });
    });

    return sections;
}

// Returns the page where the call of a note without call should stand.
//
// A footnote is on the page of its call. An endnote is far from it. So use the call of
// the closest number, on the same page of notes or on the page before.
function orphanPage(label, notePairs) {
    const match = ORPHAN_RE.exec(label);

    // A note with a call number can lose its call when the body changes. It has no page.
    if (!match) return null;

    const [, page, number] = match;
    const near = notePairs
        .filter(
            (pair) =>
                page - 1 <= pair.note_page && pair.note_page <= page && isDigits(number) && isDigits(pair.note_label),
        )
        .sort((a, b) => Math.abs(a.note_label - number) - Math.abs(b.note_label - number) || b.note_page - a.note_page);

    return near[0]?.call_page ?? Number(page);
}

// Returns the page where each section starts, or null when no heading has its title.
function startPages(sections, headings) {
    let position = 0;

    return sections.map((section) => {
        const title = plainTitle(section.title).toLowerCase();
        const place = headings.findIndex(({ text }, index) => {
            const heading = plainTitle(text).toLowerCase();
            return index >= position && heading && title.endsWith(heading);
        });

        if (place < 0) return null;
        position = place + 1;

        return headings[place].page;
    });
}

// Returns the most probable earlier note that an "op. cit." note points to.
function fullReference(label, order, notes) {
    const text = notes.get(label);
    const names = new Set(text.slice(0, OP_CIT_RE.exec(text).index).match(NAME_RE) ?? []);
    let best = null;
    let score = 0;

    for (const other of order.slice(0, order.indexOf(label))) {
        const found = new Set(notes.get(other).match(NAME_RE) ?? []);
        const shared = [...names].filter((name) => found.has(name) && !NOT_NAMES.has(name)).length;

        if (shared >= Math.max(score, 1) && !OP_CIT_RE.test(notes.get(other))) [best, score] = [other, shared];
    }

    return best;
}

const wordCounts = (text) => new Counter(words(markdownToText(text.replace(/\[\^[^\]\s]+\]:?/gu, ""))));

// Tells which words are lost, and which sections have calls and notes that do not agree.
function checkSections(book, sections, problems) {
    const total = new Counter();

    for (const { title, markdown } of sections) {
        const labels = markdown.split("\n").flatMap((line) => NOTE_RE.exec(line)?.[1] ?? []);
        const numbered = labels.filter((label) => !ORPHAN_RE.test(label)).join(" ");
        const calls = callsOf(markdown);

        total.addAll(wordCounts(markdown));

        if (calls.join(" ") !== numbered || calls.some((label, index) => label !== String(index + 1))) {
            problems.push(`${title}: calls and notes do not match`);
        }
    }

    return compareWordCounts(book, total, "Split into sections");
}

// Returns { sections, report }. body is the Markdown of the book, without frontmatter
// and without its title. Each section is
// { title, parent, page, markdown, words, notes }.
export function splitBook(body, { title: bookTitle, headings = [], notePairs = [], maxWords = MAX_WORDS }) {
    const problems = [];
    const { lines: written, notes } = splitNotes(strip(body), problems);
    const lines = dropExtraCalls(written, notes, problems);
    const sections = cutSections(lines, bookTitle, maxWords);
    const owners = new Map();
    const order = [];

    for (const section of sections) {
        for (const label of callsOf([section.title, ...section.lines].join("\n"))) {
            owners.set(label, section);
            order.push(label);
            section.notes.push(label);
        }
    }

    const pages = startPages(sections, headings);

    for (const label of notes.keys()) {
        if (owners.has(label)) continue;

        const page = orphanPage(label, notePairs);

        if (page === null) {
            problems.push(`Note ${label} has no call and no page`);

            if (sections.length > 0) sections[0].notes.push(label);
            continue;
        }

        const owner = pages.findLastIndex((start) => start !== null && start <= page);
        sections[Math.max(owner, 0)].notes.push(label);
    }

    const distantReferences = [];
    const contents = sections.map((section, index) => {
        const called = section.notes.filter((label) => owners.has(label));
        const numbers = new Map(called.map((label, position) => [label, String(position + 1)]));
        const text = strip([`# ${section.title}`, "", ...section.lines].join("\n"));

        for (const label of called.filter((item) => OP_CIT_RE.test(notes.get(item)))) {
            const source = fullReference(label, order, notes);

            if (source !== null && owners.get(source) === section) continue;

            distantReferences.push({
                section: index + 1,
                note: numbers.get(label),
                text: notes.get(label).split("\n")[0].replace(NOTE_RE, "").slice(0, 120),
                probable_reference: source && notes.get(source).replace(NOTE_RE, "").slice(0, 300),
            });
        }

        return {
            title: plainTitle(section.title),
            parent: section.parent,
            page: pages[index],
            markdown: [text, ...section.notes.map((label) => notes.get(label))]
                .join("\n\n")
                .replace(/\[\^([^\]\s]+)\]/gu, (_, label) => `[^${numbers.get(label) ?? label}]`)
                .replace(/\n{3,}/gu, "\n\n"),
            words: countLines(section.lines),
            notes: Object.fromEntries(section.notes.map((label) => [numbers.get(label) ?? label, label])),
        };
    });
    const book = wordCounts([...lines, ...notes.values()].join("\n"));
    // The text before the first heading takes the title of the book.
    if (!parseHeading(lines[0])) book.addAll(wordCounts(bookTitle));
    const wordDifferences = checkSections(book, contents, problems);

    return {
        sections: contents,
        report: {
            distant_references: distantReferences,
            ...(problems.length > 0 ? { note_problems: problems } : {}),
            ...(wordDifferences.missing ? { section_words: wordDifferences } : {}),
        },
    };
}
