// Matches footnote calls with note texts, without any PDF link.

import { Counter } from "../lib/counter.js";
import { LETTER, isDigits, withoutMarks } from "../lib/text.js";

const EQUAL = 10;
const EQUAL_FAR = 7;
const ONE_CHANGED = 4;
const ONE_LOST = 3;
const SHARED_NAME = 3;
const WORD_RE = new RegExp(`${LETTER}{4,}`, "gu");

// Returns the words that start with a capital, without their accents.
const namesOf = (text) =>
    new Set(
        (text.match(WORD_RE) ?? [])
            .filter((word) => /^\p{Lu}/u.test(word))
            .map((word) => withoutMarks(word.toLowerCase())),
    );

// Returns, for each page, the notes that share a rare name with its text.
function notesByPage(pageTexts, noteTexts) {
    const names = new Map([...pageTexts].map(([page, text]) => [page, namesOf(text)]));
    const counts = new Counter([...names.values()].flatMap((found) => [...found]));
    const limit = Math.max(3, 0.03 * names.size);
    const notes = new Map();

    noteTexts.forEach((text, index) => {
        for (const name of namesOf(text)) {
            if (counts.get(name) > 0 && counts.get(name) <= limit) {
                if (!notes.has(name)) notes.set(name, []);
                notes.get(name).push(index);
            }
        }
    });

    return new Map(
        [...names].map(([page, found]) => [page, new Set([...found].flatMap((name) => notes.get(name) ?? []))]),
    );
}

// Gives points to two different numbers, when only one digit is wrong.
function digitScore(call, text) {
    if (call.length === text.length) {
        const changed = Array.from(call).filter((digit, index) => digit !== text[index]).length;
        return call.length >= 2 && changed === 1 ? ONE_CHANGED : 0;
    }

    const [short, long] = [call, text].sort((a, b) => a.length - b.length);

    if (long.length !== short.length + 1) return 0;

    return Array.from(long).some((_, index) => long.slice(0, index) + long.slice(index + 1) === short) ? ONE_LOST : 0;
}

// Returns a Map: call index -> text index.
//
// calls and texts are lists of { page, label } in reading order. section holds the
// pages of the notes sections. pageTexts is a Map: page -> text. noteTexts gives the
// text of each note, in the order of texts.
//
// Notes on the same page match first. The other notes match in reading order, with the
// best total of points. The same number gives the most points. The model can also read
// a number badly. So a number with one wrong digit still gives some points, and so does
// a rare name that stands both in the note and on the page of the call.
export function matchNotes(calls, texts, { section = new Set(), pageTexts = new Map(), noteTexts = [] } = {}) {
    const pairs = new Map();
    const free = new Map();
    const keyOf = ({ page, label }) => `${page} ${label}`;

    texts.forEach((text, index) => {
        if (!free.has(keyOf(text))) free.set(keyOf(text), []);
        free.get(keyOf(text)).push(index);
    });
    calls.forEach((call, index) => {
        const waiting = free.get(keyOf(call));
        if (waiting?.length > 0) pairs.set(index, waiting.shift());
    });

    const used = new Set(pairs.values());
    const left = [...calls.keys()].filter((index) => !pairs.has(index));
    const right = [...texts.keys()].filter((index) => !used.has(index));
    // A book with footnotes keeps each text near its call.
    const reach = pairs.size > 0.8 * calls.length ? 1 : Infinity;
    const shared = notesByPage(pageTexts, noteTexts);

    const score = (callIndex, textIndex) => {
        const call = calls[callIndex];
        const text = texts[textIndex];
        const distance = text.page - call.page;

        if (distance < 0 || distance > reach) return 0;

        const isNear = section.has(text.page) || distance <= 1;

        if (call.label === text.label) return isNear ? EQUAL : EQUAL_FAR;
        if (!isNear || !isDigits(call.label) || !isDigits(text.label)) return 0;

        return digitScore(call.label, text.label) + (shared.get(call.page)?.has(textIndex) ? SHARED_NAME : 0);
    };

    const best = Array.from({ length: left.length + 1 }, () => new Int32Array(right.length + 1));

    for (let i = left.length - 1; i >= 0; i -= 1) {
        for (let j = right.length - 1; j >= 0; j -= 1) {
            const points = score(left[i], right[j]);
            best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], points && points + best[i + 1][j + 1]);
        }
    }

    let i = 0;
    let j = 0;

    while (i < left.length && j < right.length) {
        const points = score(left[i], right[j]);

        if (points && best[i][j] === points + best[i + 1][j + 1]) {
            pairs.set(left[i], right[j]);
            i += 1;
            j += 1;
        } else if (best[i + 1][j] >= best[i][j + 1]) {
            i += 1;
        } else {
            j += 1;
        }
    }

    return pairs;
}
