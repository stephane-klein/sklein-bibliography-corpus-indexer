// Links the notes that an EPUB file writes as plain text, such as "[8]".
//
// Such a book has "[8]" in a chapter and a paragraph "[8] The note" at the end. The
// numbers start again at 1 in each chapter. This step writes real links, so the rest of
// the conversion reads them like the notes of any other book.

import { posix } from "node:path";

const NOTE_START_RE = /(<(?:p|li|div)\b[^>]*>(?:\s|&nbsp;|&#160;|<(?:span|a|b|i|em|strong)\b[^>]*>)*)\[(\d{1,3})\]/giu;
const CALL_RE = /\[(\d{1,3})\]/gu;

function isInLink(html, index) {
    const before = html.slice(0, index);
    const opening = before.lastIndexOf("<a ");

    return opening > before.lastIndexOf("</a>") && /^<a\s[^>]*href=[^>]*[^/]>/u.test(before.slice(opening));
}

// Returns the lists of numbers that count 1, 2, 3... Another number is a year or a page.
function countingGroups(items) {
    const groups = [];

    for (const item of items) {
        const group = groups.at(-1);

        if (item.number === 1) groups.push([item]);
        else if (group && item.number === group.length + 1) group.push(item);
    }

    return groups;
}

function findNotes(documents) {
    return countingGroups(
        documents.flatMap(({ html }, document) =>
            [...html.matchAll(NOTE_START_RE)]
                .map((match) => ({ document, start: match.index + match[1].length, number: Number(match[2]) }))
                .filter(({ start }) => !isInLink(html, start)),
        ),
    );
}

// The calls of one file make one group, so a second "[1]" is not a call.
function findCalls(documents, notes) {
    const noteStarts = new Set(notes.flat().map(({ document, start }) => `${document}:${start}`));

    return documents.flatMap(({ html }, document) => {
        const calls = [];

        for (const match of html.matchAll(CALL_RE)) {
            const isNext = Number(match[1]) === calls.length + 1;

            if (isNext && !noteStarts.has(`${document}:${match.index}`) && !isInLink(html, match.index)) {
                calls.push({ document, start: match.index, number: calls.length + 1 });
            }
        }

        return calls.length > 0 ? [calls] : [];
    });
}

// Returns the documents with links. A group of notes goes with the next file that has the
// same number of calls. When no file has this number, its notes stay as they are.
export function linkPlainNotes(documents, report) {
    const notes = findNotes(documents);
    const calls = findCalls(documents, notes);
    const edits = documents.map(() => []);
    let position = 0;

    notes.forEach((group, groupIndex) => {
        const found = calls.findIndex((items, index) => index >= position && items.length === group.length);

        if (found < 0) {
            report.unlinked_notes += group.length;
            return;
        }

        position = found + 1;
        report.linked_plain_notes += group.length;

        group.forEach((note, index) => {
            const call = calls[found][index];
            const [callId, noteId] = [`plain-call-${groupIndex}-${index}`, `plain-note-${groupIndex}-${index}`];
            const link = (id, target, targetId) =>
                `<a id="${id}" href="${posix.basename(documents[target].href)}#${targetId}">${note.number}</a>`;

            edits[call.document].push({ ...call, text: link(callId, note.document, noteId) });
            edits[note.document].push({ ...note, text: link(noteId, call.document, callId) });
        });
    });

    return documents.map(({ href, html }, index) => {
        let result = html;

        for (const { start, number, text } of edits[index].sort((a, b) => b.start - a.start)) {
            result = result.slice(0, start) + text + result.slice(start + `[${number}]`.length);
        }

        return { href, html: result };
    });
}
