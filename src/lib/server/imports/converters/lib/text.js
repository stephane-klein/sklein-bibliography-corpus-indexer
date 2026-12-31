// Text helpers. Several ones follow the rules of Python, because the thresholds
// of this pipeline were measured with the Python version.

// One letter: \p{L}. Python also counts signs such as ² or Ⅷ as word letters.
export const LETTER = "[\\p{L}\\p{Nl}\\p{No}]";
export const WORD_CHAR = "[\\p{L}\\p{N}_]";
export const NOT_WORD_CHAR = "[^\\p{L}\\p{N}_]";
// JavaScript limits \b to ASCII letters. These two work with accents.
export const WORD_START = `(?<!${WORD_CHAR})(?=${WORD_CHAR})`;
export const WORD_END = `(?<=${WORD_CHAR})(?!${WORD_CHAR})`;

export const WORD_EDGE = `(?:${WORD_START}|${WORD_END})`;

const SPACE = "[\\s\\x1c-\\x1f\\x85]";
const LEFT_SPACE_RE = new RegExp(`^${SPACE}+`, "u");
const RIGHT_SPACE_RE = new RegExp(`${SPACE}+$`, "u");
// eslint-disable-next-line no-control-regex
const LINE_END_RE = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u;

export const lstrip = (text) => text.replace(LEFT_SPACE_RE, "");
export const rstrip = (text) => text.replace(RIGHT_SPACE_RE, "");
export const strip = (text) => rstrip(lstrip(text));
export const isBlank = (text) => strip(text) === "";

export function stripChars(text, chars) {
    let start = 0;
    let end = text.length;

    while (start < end && chars.includes(text[start])) start += 1;
    while (end > start && chars.includes(text[end - 1])) end -= 1;

    return text.slice(start, end);
}

export function splitLines(text) {
    const lines = text.split(LINE_END_RE);

    if (lines.at(-1) === "") lines.pop();

    return lines;
}

// Splits on spaces and never returns an empty string.
// eslint-disable-next-line no-control-regex
export const splitSpaces = (text) => text.split(/[\s\x1c-\x1f\x85]+/u).filter(Boolean);

// Cuts by character, so a sign outside the basic plane stays whole.
export const preview = (text, length) => Array.from(text).slice(0, length).join("");

export const escapeRegExp = (text) => text.replace(/[\\^$.*+?()[\]{}|/-]/gu, "\\$&");

export const withoutMarks = (text) => text.normalize("NFKD").replace(/\p{Mn}/gu, "");

export const casefold = (text) => text.toLowerCase().replaceAll("ß", "ss");

export const isLetter = (char) => /^\p{L}$/u.test(char);
export const isDigits = (text) => /^[\p{Nd}⁰¹²³⁴-⁹₀-₉]+$/u.test(text);

const ENTITIES = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: "\u00a0",
    laquo: "«",
    raquo: "»",
    hellip: "…",
    mdash: "—",
    ndash: "–",
    rsquo: "’",
    lsquo: "‘",
    ldquo: "“",
    rdquo: "”",
    deg: "°",
    times: "×",
    euro: "€",
    copy: "©",
    ensp: "\u2002",
    emsp: "\u2003",
    thinsp: "\u2009",
};

export function unescapeHtml(text) {
    return text.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z]+));/gu, (match, decimal, hexadecimal, name) => {
        if (name) return ENTITIES[name] ?? match;

        const code = decimal ? Number(decimal) : Number.parseInt(hexadecimal, 16);

        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    });
}
