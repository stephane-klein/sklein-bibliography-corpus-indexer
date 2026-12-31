// Writes headings, signatures and ordinals in the same style for every book.

import { Counter } from "../lib/counter.js";
import { SequenceMatcher } from "../lib/sequence-matcher.js";
import { LETTER, WORD_START, isLetter, splitLines, strip, stripChars, withoutMarks } from "../lib/text.js";
import { findLine } from "./lines.js";
import { FORMULA_SOURCE, joinLineHyphens, words } from "./page-text.js";

const MAX_SIGNATURE_WORDS = 30;
const SIGNATURE_SHIFT = 36;
const LETTERS_RE = new RegExp(`${LETTER}+`, "gu");
const ROMAN_RE = /^(?=.)X{0,3}(?:IX|IV|V?I{0,3})$/u;
// A capital is normal at the start of a sentence, so it proves nothing there.
const SENTENCE_START_RE = /(?:^|[.!?…:«»“”"([—–•-])\s*$/u;
// A capital starts a heading. It also follows a number: "II - ", "1.2 ", "a) ".
const HEADING_START_RE = new RegExp(
    "(?:^|[.!?…]" +
        `|^[^\\p{L}\\p{N}_]*(?:${LETTER}+\\s+)?(?:[IVXLC]+|\\d+|[A-H])\\s*[.):–—-]+` +
        '|^[^\\p{L}\\p{N}_]*\\d+(?:\\.\\d+)+\\s)[\\s«“"(*]*$',
    "iu",
);

// The end of an ordinal or an abbreviation, printed above the line. It follows a
// number, a Roman number or one capital. So a note call never looks like it.
const RAISED_RE = new RegExp(
    `${WORD_START}(\\d+|[IVXLC]+|[ivxlc]+|[A-Z])` +
        `(?:<sup>(${LETTER}{1,4})</sup>|([ᵈᵉᵍʰˡᵐⁿʳˢᵗ]{1,4}))(?![\\p{L}\\p{N}])`,
    "gu",
);
const RAISED = new Set("e er ers re res ère ème èmes me mes lle lles gr nd nde st rd th".split(" "));
const ORDINAL_CALL_RE = new RegExp(`${WORD_START}(\\d+|[IVXLC]+)\\[\\^(${LETTER}{1,4})\\](?!:)`, "gu");

const DOLLAR_RE = new RegExp(`${FORMULA_SOURCE}|(?<!\\\\)\\$`, "gsu");
export const TABLE_SEPARATOR_RE = /^\|(?:\s*:?-{3,}:?\s*\|)+\s*$/u;

// Writes XVIIIᵉ, 1<sup>er</sup> and M<sup>me</sup> as XVIIIe, 1er and Mme.
export function plainOrdinals(markdown) {
    return markdown.replace(RAISED_RE, (match, start, tagged, raised) => {
        const letters = (tagged ?? raised).normalize("NFKC");
        return RAISED.has(letters) ? start + letters : match;
    });
}

// The model can write the raised letters of XX<sup>e</sup> as a note call: XX[^e]. This
// writes them as raised letters, except when the page has a note with this label.
export function repairOrdinalCalls(markdown) {
    return markdown.replace(ORDINAL_CALL_RE, (match, start, letters) =>
        RAISED.has(letters) && !markdown.includes(`[^${letters}]:`) ? `${start}<sup>${letters}</sup>` : match,
    );
}

// Writes \$ for a dollar amount. Leaves the formulas between $ alone.
export const escapeDollars = (markdown) => markdown.replace(DOLLAR_RE, (match) => (match.length > 1 ? match : "\\$"));

// Gives a header to a Markdown table that has none.
//
// A table whose printed header is on the previous page arrives without a row like
// |---|---|. The viewer then shows its lines as text. Adds an empty header row and
// this separator line.
export function withTableHeader(markdown) {
    const lines = markdown.split("\n");
    const isRow = (line) => line?.trimStart().startsWith("|");

    return lines
        .flatMap((line, index) => {
            const isFirstRow = isRow(line) && !isRow(lines[index - 1]);
            const hasHeader = isRow(lines[index + 1]) && TABLE_SEPARATOR_RE.test(strip(lines[index + 1]));

            if (!isFirstRow || hasHeader) return [line];

            const columns = stripChars(strip(line), "|").split("|").length;

            return [`|${"  |".repeat(columns)}`, `|${"---|".repeat(columns)}`, line];
        })
        .join("\n");
}

function startsWith(line, letters) {
    // Small capitals can cut a name into pieces, so compare the letters.
    const printed = words(line.text).join("");

    if (printed.length < Math.min(3, letters.length)) return false;

    return new SequenceMatcher(printed, letters.slice(0, printed.length)).ratio() >= 0.6;
}

// Tells if the last paragraph of a quotation is its signature.
//
// text is the last paragraph of the quotation. before is the paragraph above it, on
// the same page. Both are plain text. A signature is short, and it starts further
// right than the quotation.
export function isSignature(lines, text, before) {
    const wanted = words(text);

    if (wanted.length === 0 || wanted.length > MAX_SIGNATURE_WORDS || /^\s*[«“"]/u.test(text)) return false;

    const start = findLine(lines, words(before), { fromEnd: false });

    if (start < 0) return false;

    const found = lines.findIndex((line, index) => index > start && startsWith(line, wanted.join("")));

    if (found < 0) return false;

    return lines[found].left > Math.min(...lines.slice(start, found).map((line) => line.left)) + SIGNATURE_SHIFT;
}

function nameCase(word) {
    if (["DE", "DU", "DES"].includes(word)) return word.toLowerCase();
    if (ROMAN_RE.test(word)) return word;

    return word[0] + word.slice(1).toLowerCase();
}

// Returns the signature on one line, such as: -- Karl Marx, *Le Capital*.
export function signatureLine(markdown) {
    const text = strip(markdown.replaceAll("\\\n", " ").replace(/\s+/gu, " "))
        .replace(/^[-–—]+\s*/u, "")
        .replace(/(?<!\*)\* \*(?!\*)/gu, " ");
    const comma = text.indexOf(",");
    let author = comma < 0 ? text : text.slice(0, comma);

    if (isCapitals(author)) author = author.replace(new RegExp(`${LETTER}{2,}`, "gu"), nameCase);

    return `-- ${author}${comma < 0 ? "" : text.slice(comma)}`;
}

// Tells if a text is printed in capitals.
export function isCapitals(text) {
    const letters = Array.from(text).filter(isLetter);

    return letters.length >= 4 && letters.filter((char) => /\p{Lu}/u.test(char)).length >= 0.8 * letters.length;
}

const formKey = (word) => withoutMarks(word.toLowerCase());
const isLowercase = (word) => word === word.toLowerCase() && word !== word.toUpperCase();

// Counts how the text of the book writes each word.
export function wordForms(rawPages) {
    const forms = new Map();

    for (const raw of rawPages) {
        const text = splitLines(joinLineHyphens(raw))
            .slice(2, -2)
            .filter((line) => !isCapitals(line))
            .join(" ");

        for (const { 0: word, index } of text.matchAll(LETTERS_RE)) {
            if (!isLowercase(word) && SENTENCE_START_RE.test(text.slice(Math.max(0, index - 4), index))) continue;

            const key = formKey(word);
            if (!forms.has(key)) forms.set(key, new Counter());
            forms.get(key).add(word);
        }
    }

    return forms;
}

// Returns a heading printed in capitals as a normal sentence.
//
// forms comes from wordForms(). Some books print no accent on the capitals. So a
// heading without any accent takes the most frequent form of each word.
export function headingCase(text, forms) {
    if (!isCapitals(text)) return text;

    const hasAccents = formKey(text) !== text.toLowerCase();

    return text.replace(LETTERS_RE, (word, index) => {
        const known = [...(forms.get(formKey(word))?.entries() ?? [])];
        const same = known.filter(([form]) => form.toLowerCase() === word.toLowerCase());
        const choices = hasAccents && same.length > 0 ? same : known;
        let form = word.toLowerCase();

        if (ROMAN_RE.test(word)) form = word;
        else if (choices.length > 0) form = choices.reduce((best, item) => (item[1] > best[1] ? item : best))[0];

        return HEADING_START_RE.test(text.slice(0, index)) ? form[0].toUpperCase() + form.slice(1) : form;
    });
}

// Removes the bold or the italics around a whole title.
function withoutEmphasis(title) {
    for (const mark of ["**", "*"]) {
        const inner = title.slice(mark.length, -mark.length);

        if (title.length > 2 * mark.length && title === mark + inner + mark) {
            return inner.includes(mark) ? title : strip(inner);
        }
    }

    return title;
}

const HEADING_RE = /^(#{1,6})\s+(.*)$/u;

export function styleHeading(text, forms) {
    const heading = HEADING_RE.exec(strip(text));

    return heading ? `${heading[1]} ${withoutEmphasis(headingCase(strip(heading[2]), forms))}` : text;
}

// A quotation has no heading. Its titles are in bold.
export function styleQuoteTitle(paragraph, forms) {
    const text = strip(paragraph);
    const title = HEADING_RE.exec(text)?.[2] ?? /^\*\*([^*]+)\*\*$/u.exec(text)?.[1];

    if (title === undefined) return paragraph;

    const written = headingCase(strip(title), forms);

    return written.startsWith("**") && written.endsWith("**") ? written : `**${withoutEmphasis(written)}**`;
}
