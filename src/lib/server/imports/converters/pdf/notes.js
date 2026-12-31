// Collects the notes of the pages, links each call to its note, and numbers them from
// the start to the end of the book.

import { isBlank, strip } from "../lib/text.js";
import { createBlock, isQuote, renderBlocks } from "./blocks.js";
import { LOWERCASE_START_RE, joinTexts } from "./lines.js";
import { matchNotes } from "./note-matching.js";
import { FORMULA_RE, markdownToText } from "./page-text.js";

const NOTE_RE = /^\[\^([^\]\s]+)\]:/u;
const NUMBERED_ITEM_RE = /^\s*(\d+)[.)]\s+(.*)$/u;
export const FINAL_MARK_RE = /[.!?…:;»”"][\s\d)»”"*]*$/u;
const CALL_RE = /\[\^([^\]\s]+)\](?!:)/gu;
const TOKEN_RE =
    /\[\^(?<explicit>[^\]\s]+)\](?!:)|<sup>(?<digits>\d+)<\/sup>|<sup>(?<letter>[A-Za-z])<\/sup>|(?<smallDigits>[⁰¹²³⁴⁵⁶⁷⁸⁹]+)|(?<smallLetters>[ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ]+)/gu;

function parseNote(block, page) {
    const [first, ...others] = block.text.split("\n");
    const match = NOTE_RE.exec(first);
    const paragraphs = [match ? strip(first.slice(match[0].length)) : "", ...others.map(strip)].filter(Boolean);

    return createNote(page, match?.[1] ?? "previous", paragraphs.length > 0 ? paragraphs : [""]);
}

const createNote = (page, label, paragraphs) => ({ page, label, paragraphs, newLabel: null });

function parseNumberedNotes(block, page) {
    const notes = [];

    for (const line of block.text.split("\n")) {
        const item = NUMBERED_ITEM_RE.exec(line);

        if (item) notes.push(createNote(page, item[1], [strip(item[2])]));
        else if (notes.length > 0 && !isBlank(line)) notes.at(-1).paragraphs.push(strip(line));
    }

    return notes;
}

// A call inside a note has the printed number of another note. This number changes in the
// Markdown, so the call becomes a raised number.
function plainCalls(note, report) {
    note.paragraphs = note.paragraphs.map((text) =>
        text.replace(CALL_RE, (_, label) => {
            report.unmatched_calls.push({ page: note.page, label });
            return `<sup>${label}</sup>`;
        }),
    );
}

// Takes the notes out of the pages. A note that continues on the next page is joined.
export function collectNotes(pages, { counts, report, adjustments }) {
    const notes = [];

    for (const page of pages) {
        page.notes = [];
        page.blocks = page.blocks.filter((block) => {
            if (block.kind === "note") {
                page.notes.push(parseNote(block, page.number));
                return false;
            }

            if (page.kind !== "notes" || block.kind !== "list") return true;

            const listNotes = parseNumberedNotes(block, page.number);
            for (const note of listNotes) adjustments.push([`${note.label}.`, ""]);
            page.notes.push(...listNotes);

            return listNotes.length === 0;
        });
    }

    for (const note of pages.flatMap((page) => page.notes)) {
        const target = note.label === "previous" ? notes.findLast((item) => item.page < note.page) : null;

        if (!target) {
            if (note.label === "previous") report.previous_without_note.push(note.page);
            notes.push(note);
            continue;
        }

        const last = target.paragraphs.at(-1);
        const [first, ...others] = note.paragraphs;
        const isCut =
            !FINAL_MARK_RE.test(strip(markdownToText(last))) ||
            LOWERCASE_START_RE.test(markdownToText(first).trimStart());

        if (isCut) {
            const joined = joinTexts(last, first, counts);
            adjustments.push([`${last}\n${first}`, joined]);
            target.paragraphs.splice(-1, 1, joined, ...others);
        } else {
            target.paragraphs.push(...note.paragraphs);
        }
    }

    for (const note of notes) plainCalls(note, report);

    return notes;
}

// Runs a function on each text of a block, and keeps what it returns.
function mapTexts(block, callback) {
    if (isQuote(block)) block.paragraphs = block.paragraphs.map(callback);
    else if (!["formula", "figure", "separator"].includes(block.kind) && block.text) block.text = callback(block.text);
}

// Finds the calls of the pages. A raised letter is a call only when its page has a note
// with this letter, and no call written [^a].
function findCalls(pages, notes) {
    const calls = [];

    for (const page of pages) {
        const written = new Set();
        const labels = new Set(notes.filter((note) => note.page === page.number).map((note) => note.label));

        for (const block of page.blocks) {
            mapTexts(block, (text) => {
                for (const match of text.matchAll(CALL_RE)) written.add(match[1]);
                return text;
            });
        }

        for (const block of page.blocks) {
            mapTexts(block, (text) => {
                const formulas = [...text.matchAll(FORMULA_RE)].map((match) => [
                    match.index,
                    match.index + match[0].length,
                ]);

                // Each call becomes a mark that no book contains. linkNotes() replaces it.
                return text.replace(TOKEN_RE, (raw, ...rest) => {
                    const groups = rest.at(-1);
                    const at = rest.at(-3);
                    const letters = groups.letter ?? groups.smallLetters?.normalize("NFKC");
                    const label = groups.explicit ?? groups.digits ?? groups.smallDigits?.normalize("NFKC") ?? letters;

                    if (formulas.some(([start, end]) => start <= at && at + raw.length <= end)) return raw;
                    if (letters && (!labels.has(label) || written.has(label))) return raw;

                    calls.push({ page: page.number, label, raw, isWritten: groups.explicit !== undefined });

                    return `\u0000${calls.length - 1}\u0000`;
                });
            });
        }
    }

    return calls;
}

// Links each call to its note. Gives the same new number to both.
export function linkNotes(pages, notes, report) {
    const pageTexts = new Map(pages.map((page) => [page.number, renderBlocks(page.blocks)]));
    const calls = findCalls(pages, notes);
    // A notes section can start at the bottom of the page before its first page.
    const section = new Set(
        pages.filter((page) => page.kind === "notes").flatMap((page) => [page.number, page.number - 1]),
    );
    const pairs = matchNotes(calls, notes, {
        section,
        pageTexts,
        noteTexts: notes.map((note) => note.paragraphs.join(" ")),
    });
    let count = 0;
    const replacements = calls.map((call, index) => {
        if (pairs.has(index)) {
            const note = notes[pairs.get(index)];
            count += 1;
            note.newLabel = String(count);
            report.note_pairs.push({
                call_page: call.page,
                number: call.label,
                note_page: note.page,
                note_label: note.label,
                new_number: count,
            });
            return `[^${count}]`;
        }

        if (call.isWritten) {
            report.unmatched_calls.push({ page: call.page, label: call.label });
            return `<sup>${call.label}</sup>`;
        }

        report.unmatched_superscripts.push({ page: call.page, raw: call.raw });

        return call.raw;
    });

    for (const block of pages.flatMap((page) => page.blocks)) {
        // eslint-disable-next-line no-control-regex
        mapTexts(block, (text) => text.replace(/\u0000(\d+)\u0000/gu, (_, index) => replacements[index]));
    }

    for (const note of notes.filter((item) => item.newLabel === null)) {
        report.orphan_notes.push({
            page: note.page,
            label: note.label,
            preview: note.paragraphs[0].slice(0, 80),
        });
    }
}

// The heading of a page of notes is useless once every note has its call.
export function removeNotesHeadings(pages, { report, adjustments }) {
    for (const page of pages) {
        const isLinked = page.notes.length > 0 && page.notes.every((note) => note.newLabel !== null);

        if (page.kind !== "notes" || !isLinked) continue;

        page.blocks = page.blocks.filter((block) => {
            if (block.kind !== "heading") return true;

            report.removed_notes_headings.push({ page: page.number, text: block.text });
            adjustments.push([block.text, ""]);

            return false;
        });
    }
}

function renderNote(note) {
    const [first, ...others] = note.paragraphs;

    return [`[^${note.newLabel}]: ${first}`.trimEnd(), ...others.map((paragraph) => `    ${paragraph}`)].join("\n\n");
}

// Writes the notes with a call first, then the notes without a call. These ones take a
// label such as p90-3: page 90, printed number 3. The second one is p90-3-2.
export function renderNotes(notes) {
    const linked = notes
        .filter((note) => note.newLabel !== null)
        .sort((a, b) => Number(a.newLabel) - Number(b.newLabel));
    const orphans = notes
        .filter((note) => note.newLabel === null)
        .map((note, index, all) => {
            const isSame = (other) => other.page === note.page && other.label === note.label;
            const rank = all.slice(0, index).filter(isSame).length + 1;

            return { ...note, newLabel: `p${note.page}-${note.label}${rank > 1 ? `-${rank}` : ""}` };
        });

    return [...linked, ...orphans].map(renderNote).join("\n\n");
}

export const createNoteBlock = (label, text) => createBlock("note", `[^${label}]: ${text}`);
