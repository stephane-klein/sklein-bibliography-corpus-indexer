// Applies the French typography rules to Markdown.

import { WORD_START } from "./text.js";

const NARROW_SPACE = "\u202f";
const HARD_SPACE = "\u00a0";
const LETTER = "[A-Za-zÀ-ÖØ-öø-ÿŒœ]";

// The rules do not touch code, tags, links, notes, addresses and formulas.
const PROTECTED_RE =
    /```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`|<[^>\n]+>|&(?:[A-Za-z][A-Za-z0-9]+|#\d+|#x[0-9A-Fa-f]+);|!\[[^\]]*\]\([^)]*\)|\[[^\]]+\]\([^)]*\)|\[\^[^\]]+\]:?|https?:\/\/[^\s)>]+|\$[^$\n]+\$/gu;

const RULES = [
    [/[ \t]+([,.])/gu, "$1"],
    [/[ \t]+»/gu, `${HARD_SPACE}»`],
    [/(?<=\S)»/gu, `${HARD_SPACE}»`],
    [/«[ \t]+/gu, `«${HARD_SPACE}`],
    [/«(?=\S)/gu, `«${HARD_SPACE}`],
    [/[ \t]+([;!?])/gu, `${NARROW_SPACE}$1`],
    [/(?<![ \t\u00a0\u202f\n])([;!?])/gu, `${NARROW_SPACE}$1`],
    [/(\S)[ \t]*:(?!\d)/gu, `$1${HARD_SPACE}:`],
    [/(\S)[ \t]*([%€])/gu, `$1${HARD_SPACE}$2`],
    [new RegExp(`${WORD_START}([Nn])\\s+[Oo]\\s+(\\d+)`, "gu"), "$1° $2"],
    [new RegExp(`(?<=${LETTER})'(?=${LETTER})`, "gu"), "’"],
];

export function applyFrenchTypography(markdown) {
    const kept = [];
    const masked = markdown.replace(PROTECTED_RE, (match) => `\u0000${kept.push(match) - 1}\u0001`);
    const written = RULES.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), masked);

    // eslint-disable-next-line no-control-regex
    return written.replace(/\u0000(\d+)\u0001/gu, (_, index) => kept[index]);
}

export const isFrench = (language) => /^fr/iu.test(language ?? "");
