// Gives each paragraph of a transcript the time at which it starts in the video. The words
// of the paragraph are searched in the captions, so no model is needed.

import { formatTimecode } from "#lib/shared/video-timecode.js";
import { Counter } from "../converters/lib/counter.js";
import { range } from "../converters/lib/numbers.js";
import { SPEAKER_LABEL } from "./speakers.js";

const SEARCH_WINDOW = 4000;
const LOOKBACK = 40;
const COMPARED_WORDS = 14;
const OVERLAP_WORDS = 20;
const MIN_WORDS = 3;
const MAX_EXACT_WORDS = 8;

const LEADING_TIMECODE = /^\[\d{1,2}:\d{2}(?::\d{2})?\][ \t]*/;
const HEADING = /^#{1,6}\s/;
const STRUCTURED = /^\s*(?:[-*]|\d+\.|\||>)\s/;

export const comparableWords = (text) =>
    String(text ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word !== "");

const buildTimeline = (lines) =>
    lines.flatMap(({ start, text }) => comparableWords(text).map((word) => ({ word, start })));

const hasWordsAt = (timeline, words, position) =>
    words.every((word, offset) => timeline[position + offset]?.word === word);

function findExactWords(timeline, words, positions) {
    const sizes = range(MIN_WORDS, Math.min(MAX_EXACT_WORDS, words.length) + 1).reverse();

    for (const size of sizes) {
        const position = positions.find((candidate) => hasWordsAt(timeline, words.slice(0, size), candidate));

        if (position !== undefined) return position;
    }

    return null;
}

const countSharedWords = (timeline, words, position) => {
    const nearby = new Counter(timeline.slice(position, position + OVERLAP_WORDS).map(({ word }) => word));

    return words.length - new Counter(words).minus(nearby).total();
};

// The model corrects some words that YouTube misheard, so the first words of a paragraph can
// be absent from the captions.
function findSimilarWords(timeline, words, positions) {
    const needed = Math.min(MAX_EXACT_WORDS, Math.max(MIN_WORDS, Math.ceil(words.length * 0.5)));
    const best = positions.reduce(
        (found, position) => {
            const score = countSharedWords(timeline, words, position);

            return score > found.score ? { position, score } : found;
        },
        { position: null, score: 0 },
    );

    return best.score >= needed ? best.position : null;
}

function findPosition(timeline, words, { cursor, lookback }) {
    const positions = range(Math.max(0, cursor - lookback), Math.min(timeline.length, cursor + SEARCH_WINDOW));

    return findExactWords(timeline, words, positions) ?? findSimilarWords(timeline, words, positions);
}

const comparedWordsOf = (block) =>
    HEADING.test(block) || STRUCTURED.test(block)
        ? []
        : comparableWords(block.replace(SPEAKER_LABEL, "")).slice(0, COMPARED_WORDS);

// Returns { markdown, paragraphs, aligned }. A paragraph that is not found keeps no timecode.
export function addTimecodes(markdown, lines) {
    const timeline = buildTimeline(lines);
    const blocks = markdown
        .split(/\n{2,}/)
        .map((block) => block.trim().replace(LEADING_TIMECODE, ""))
        .filter((block) => block !== "");
    let cursor = 0;
    let lastSeconds = 0;

    const dated = blocks.map((block) => {
        const words = comparedWordsOf(block);

        if (words.length < MIN_WORDS) return { block, isParagraph: false };

        // A time never goes back. When the first match does, the search starts again after it.
        const match = [LOOKBACK, 0]
            .map((lookback) => findPosition(timeline, words, { cursor, lookback }))
            .find((position) => position !== null && Math.floor(timeline[position].start) >= lastSeconds);

        if (match === undefined) return { block, isParagraph: true };

        lastSeconds = Math.floor(timeline[match].start);
        cursor = match + Math.min(5, words.length);

        return { block: `[${formatTimecode(lastSeconds)}] ${block}`, isParagraph: true, isAligned: true };
    });

    return {
        markdown: dated.map(({ block }) => block).join("\n\n"),
        paragraphs: dated.filter(({ isParagraph }) => isParagraph).length,
        aligned: dated.filter(({ isAligned }) => isAligned).length,
    };
}
