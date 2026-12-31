// Finds the notes and the quotations that the model did not mark. No model call.

import { median } from "../lib/numbers.js";
import { NOT_WORD_CHAR, WORD_EDGE, escapeRegExp, isBlank, isDigits, splitSpaces, strip } from "../lib/text.js";
import { blockOffset, findBlock, textLines } from "./lines.js";
import { FORMULA_RE, markdownToText, words } from "./page-text.js";
import { OBJECT } from "./pdfium.js";

const CALL_RE = /\[\^([^\]\s]+)\](?!:)/gu;
const NOTE_RE = /^\[\^([^\]\s]+)\]:/u;
const NOT_TEXT_RE = /^(?:[>#|]|!\[|\$\$|[-*+] |\d+[.)º°] |\[\^)/u;
const CAPTION_RE = new RegExp(`^${NOT_WORD_CHAR}*(?:tableau|table|figure|graphique|source)${WORD_EDGE}`, "iu");
const QUOTE_SHIFT = 15;
const SAME_LEFT = 6;
const MIN_WORDS = 8;

const isIndented = (line) => line.startsWith("    ") || line.startsWith("\t");

function splitNotes(markdown) {
    const body = [];
    const notes = [];
    let inNote = false;

    for (const line of markdown.split("\n")) {
        if (NOTE_RE.test(line)) {
            notes.push(line);
            inNote = true;
        } else if (inNote && (isBlank(line) || isIndented(line))) {
            notes[notes.length - 1] += `\n${line}`;
        } else if (!isBlank(line)) {
            inNote = false;
            body.push(line);
        }
    }

    return { body, notes };
}

// Returns the printed lines below the short rule that starts the notes.
//
// Returns an empty list when the page has no such rule. A table also has rules, so
// the lines below must be smaller than the lines above.
export function noteLines(page) {
    const { width, height } = page;
    const rules = page
        .objectBoxes([OBJECT.path], 4)
        .filter(
            ([left, bottom, right, top]) =>
                0.1 * width < right - left &&
                right - left < 0.45 * width &&
                top - bottom < 2 &&
                left < 0.35 * width &&
                top < 0.78 * height,
        )
        .map((box) => box[3]);

    if (rules.length === 0) return [];

    const lines = textLines(page);
    const rule = Math.min(...rules);
    const above = lines.filter((line) => line.top > rule + 1 && line.text.length > 40);
    const below = lines.filter((line) => line.top < rule - 1);
    const size = (part) => median(part.map((line) => line.height));

    if (above.length === 0 || below.length === 0) return [];

    return size(below) >= 0.92 * size(above) ? [] : below;
}

// Returns { word, number } for each small number printed above the line. Use it for a
// digital book only: a scan has no exact boxes.
export function raisedNumbers(page) {
    return page.withText((text) => {
        const characters = text.characters();
        const found = [];
        let index = 0;

        while (index < characters.length) {
            if (!isDigits(characters[index])) {
                index += 1;
                continue;
            }

            let end = index;
            while (end < characters.length && isDigits(characters[end])) end += 1;

            const boxes = [];
            for (let near = Math.max(0, index - 40); near < index; near += 1) {
                if ("aeimnorsuvcxz".includes(characters[near])) boxes.push(text.box(near));
            }

            const before = words(
                characters
                    .slice(Math.max(0, index - 30), index)
                    .join("")
                    .replaceAll("\ufffe", ""),
            );

            if (boxes.length > 0 && before.length > 0 && end - index <= 4) {
                const small = median(boxes.map((box) => box[3] - box[1]));
                const [, bottom, , top] = text.box(index);
                const line = boxes.at(-1);

                if (line[1] + 0.3 * small < bottom && bottom < line[3] + small && top - bottom < 1.3 * small) {
                    found.push({ word: before.at(-1), number: characters.slice(index, end).join("") });
                }
            }

            index = end;
        }

        return found;
    });
}

const missing = (wanted, found) => [...wanted].filter((item) => !found.has(item)).sort();

// Returns the problems of one page, as sentences for the second call.
//
// lines comes from textLines(), notesArea from noteLines(), raised from
// raisedNumbers(), margin from bodyMargins() and links from linkedNotes().
export function structureProblems({ markdown, kind, lines, notesArea, raised, margin, links, pageNumber }) {
    if (kind !== "body" && kind !== "notes") return [];

    const { body, notes } = splitNotes(markdown);
    const calls = new Set([...markdown.matchAll(CALL_RE)].map((match) => match[1]));
    const texts = new Set(notes.map((note) => NOTE_RE.exec(note)[1]));
    const wantedCalls = new Set(links.filter((link) => link.page === pageNumber).map((link) => link.number));
    const wantedTexts = new Set(links.filter((link) => link.note_page === pageNumber).map((link) => link.number));

    if (kind === "body") {
        for (const label of texts) if (label !== "previous") wantedCalls.add(label);

        const plain = body
            .filter((line) => !line.trimStart().startsWith("|") && !CAPTION_RE.test(line))
            .join("\n")
            .replace(FORMULA_RE, " ");

        for (const { word, number } of raised) {
            if (isDigits(word) || plain.includes(`[^${number}]`)) continue;

            const written = new RegExp(`${escapeRegExp(word)}${NOT_WORD_CHAR}{0,6}${number}(?!\\d)`, "iu");
            if (written.test(plain)) wantedCalls.add(number);
        }
    } else {
        wantedTexts.clear();
    }

    const problems = [
        ...missing(wantedCalls, calls).map((number) => `The call of note ${number} is not written [^${number}].`),
        ...missing(wantedTexts, texts).map((number) => `The text of note ${number} does not start with [^${number}]:.`),
    ];

    for (const line of body) {
        const text = strip(markdownToText(line));

        if (words(text).length < MIN_WORDS || NOT_TEXT_RE.test(line) || CAPTION_RE.test(text)) continue;

        const start = splitSpaces(text).slice(0, 8).join(" ");
        const block = findBlock(lines, text);

        if (notes.length > 0 && block.length > 0 && notesArea.length > 0) {
            const lowest = Math.max(...notesArea.map((item) => item.top));

            if (block.every((item) => item.top <= lowest)) {
                problems.push(`The paragraph "${start}" is below the rule of the notes. It is the text of a note.`);
                continue;
            }
        }

        if (kind !== "body" || block.length < 3) continue;

        // Lines that do not start at the same place are not one paragraph.
        const lefts = block.slice(1).map((item) => item.left);
        if (Math.max(...lefts) - Math.min(...lefts) > SAME_LEFT) continue;

        const offset = blockOffset(lines, text, margin);

        if (offset !== null && offset > QUOTE_SHIFT) {
            problems.push(`The paragraph "${start}" is indented. Check if it is a quotation.`);
        }
    }

    return problems;
}
