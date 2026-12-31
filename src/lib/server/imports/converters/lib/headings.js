// Reads and changes the headings of a Markdown document.

import { splitLines } from "./text.js";

const HEADING_RE = /^(#{1,6})[ \t]+(.*?)\s*$/u;

// Returns { level, text } for a heading line, or null.
export function parseHeading(line) {
    const heading = HEADING_RE.exec(line ?? "");

    return heading ? { level: heading[1].length, text: heading[2] } : null;
}

export const writeHeading = (level, text) => `${"#".repeat(level)} ${text}`;

// Returns the headings with their line index. The lines of a code block do not count.
export function listHeadings(lines) {
    let isInCode = false;

    return lines.flatMap((line, index) => {
        if (/^\s*(?:```|~~~)/u.test(line)) {
            isInCode = !isInCode;
            return [];
        }

        const heading = isInCode ? null : parseHeading(line);

        return heading?.text ? { ...heading, line: index } : [];
    });
}

// Moves each heading one level down. The title of the book takes the first level.
export function shiftHeadings(markdown) {
    const lines = splitLines(markdown);

    for (const { level, text, line } of listHeadings(lines)) {
        if (level < 6) lines[line] = writeHeading(level + 1, text);
    }

    return lines.join("\n");
}
