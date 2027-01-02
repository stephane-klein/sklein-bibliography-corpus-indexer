import { unescapeHtml } from "../converters/lib/text.js";

const CUE_TIMING = /^(?:(\d{2,}):)?(\d{2}):(\d{2})\.(\d{3})\s+-->/;

const startOf = ([, hours = "0", minutes, seconds, milliseconds]) =>
    Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(milliseconds) / 1000;

const captionText = (line) =>
    unescapeHtml(line.replace(/<[^>]*>/g, ""))
        .replace(/\s+/g, " ")
        .trim();

// Returns the lines of a WebVTT file as [{ start, text }]. YouTube repeats a line of its
// automatic captions in the next cues. Each line is kept once.
export function readCaptionLines(vtt) {
    return String(vtt ?? "")
        .replace(/\r\n?/g, "\n")
        .split(/\n{2,}/)
        .flatMap((block) => {
            const rows = block.split("\n");
            const timingIndex = rows.findIndex((row) => CUE_TIMING.test(row.trim()));

            if (timingIndex === -1) return [];

            const start = startOf(CUE_TIMING.exec(rows[timingIndex].trim()));

            return rows.slice(timingIndex + 1).map((row) => ({ start, text: captionText(row) }));
        })
        .filter(({ text }) => text !== "")
        .filter(({ text }, index, lines) => text !== lines[index - 1]?.text);
}

const lengthOf = (lines) => lines.reduce((total, { text }) => total + text.length + 1, 0);

// Returns the index of the line that follows the longest pause near the end of the part.
function findCut(lines, maxCharacters) {
    let length = 0;
    const candidates = lines
        .map((line, index) => {
            const candidate = { index, length, pause: line.start - (lines[index - 1]?.start ?? line.start) };
            length += line.text.length + 1;

            return candidate;
        })
        .filter((candidate) => candidate.index > 0 && candidate.length <= maxCharacters);
    const last = candidates.filter((candidate) => candidate.length >= maxCharacters * 0.8);
    const choices = last.length > 0 ? last : candidates.slice(-1);

    return choices.reduce((best, choice) => (choice.pause > best.pause ? choice : best), choices[0])?.index ?? 1;
}

// Cuts a long transcript into parts that one model call can answer. A cut follows a pause
// of the speaker, which is often the end of a sentence.
export function splitCaptionLines(lines, maxCharacters) {
    if (lines.length < 2 || lengthOf(lines) <= maxCharacters) return [lines];

    const cut = findCut(lines, maxCharacters);

    return [lines.slice(0, cut), ...splitCaptionLines(lines.slice(cut), maxCharacters)];
}

export const captionsText = (lines) => lines.map(({ text }) => text).join("\n");
