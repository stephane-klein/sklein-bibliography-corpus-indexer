// Writes in the HTML what an EPUB book says only in its style sheet: the italic, the bold
// and some spaces. The other steps read only the tags and the text.
//
// An EPUB file made from a PDF file can have no space between two words. The last letter of
// the word then has a wide letter-spacing, and the reader sees a space.

import { parseHtmlRoot } from "./structure.js";

const SPAN_TAG_RE = /<(\/?)span\b([^>]*)>/giu;
const BLOCK_TAGS = new Set([
    "ADDRESS",
    "BLOCKQUOTE",
    "CAPTION",
    "DD",
    "DIV",
    "DT",
    "FIGCAPTION",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "LI",
    "P",
    "PRE",
    "SECTION",
    "TD",
    "TH",
    "X-MD-ROOT",
]);
const HEADING_TAG_RE = /^H[1-6]$/u;
// A wide letter-spacing, as a part of the font size.
const SPACE_RATIO = 0.15;
// Some letters with a wide spacing can be an ornament. A book that loses its spaces has many.
const MIN_SPACED_LETTERS = 20;
// Two parts of a sentence that touch each other, such as "(1969),The" or "far.Slowly".
// An initial, such as "J.", is not the end of a sentence.
const PART_END_RE = /(?:[:;,!?”)]|(?<!\b\p{L})\.)$/u;
const CAPITAL_START_RE = /^[\p{Lu}“‘«(]/u;
const WORD_START_RE = /^[\p{L}\p{N}\p{Sc}“‘«(]/u;
const BOLD_WEIGHT = 600;

// Nothing is visible between these two tags, so they hold one emphasis.
const GAP = String.raw`((?:\s|<a\b[^>]*>\s*</a>|<span\b[^>]*>\s*</span>)*)`;
const MERGES = [
    new RegExp(`</em></strong>${GAP}<strong\\b(?![^>]*\\bid=)[^>]*><em>`, "giu"),
    new RegExp(`</em>${GAP}<em\\b(?![^>]*\\bid=)[^>]*>`, "giu"),
    new RegExp(`</strong>${GAP}<strong\\b(?![^>]*\\bid=)[^>]*>`, "giu"),
];

// Markdown cannot show the emphasis of a punctuation mark alone.
const EMPTY_EMPHASIS = [/<em\b[^>]*>([^\p{L}\p{N}<]*)<\/em>/giu, /<strong\b[^>]*>([^\p{L}\p{N}<]*)<\/strong>/giu];

const textNodesOf = (node) =>
    node.nodeType === 3 ? [node] : Array.from(node.childNodes ?? []).flatMap((child) => textNodesOf(child));

const isItalic = (style) => style.fontStyle === "italic";
const hasTag = (span, tags) => Boolean(span.closest(tags) ?? span.querySelector(tags));
const isBold = (style) => style.fontWeight >= BOLD_WEIGHT;

function blockOf(element) {
    let current = element;

    while (!BLOCK_TAGS.has(current.nodeName.toUpperCase())) current = current.parentNode;

    return current;
}

// Tells, for each block, its texts and the emphasis that covers it from end to end. This
// emphasis is the style of the block: it does not mark some words.
function createBlockReader(styleEngine) {
    const blocks = new Map();

    return (element) => {
        const block = blockOf(element);

        if (!blocks.has(block)) {
            const texts = textNodesOf(block).filter((node) => node.textContent !== "");
            const styles = texts
                .filter((node) => node.textContent.trim() !== "")
                .map((node) => styleEngine.styleOf(node.parentNode));

            blocks.set(block, {
                texts,
                isItalic: styles.every((style) => isItalic(style)),
                isBold: HEADING_TAG_RE.test(block.nodeName) || styles.every((style) => isBold(style)),
            });
        }

        return blocks.get(block);
    };
}

const isSpaced = (element, styleEngine) => {
    const { letterSpacing, fontSize } = styleEngine.styleOf(element);

    return element.textContent.length === 1 && letterSpacing >= SPACE_RATIO * fontSize;
};

// Tells if the space after this <span> is lost.
function isSpaceLost(span, texts, styleEngine) {
    const last = textNodesOf(span).findLast((text) => text.textContent !== "");
    const following = texts[texts.indexOf(last) + 1];

    if (!following) return false;

    // A word can have a wide letter-spacing on all its letters. It gets no space.
    if (isSpaced(span, styleEngine) && !isSpaced(following.parentNode, styleEngine)) {
        return WORD_START_RE.test(following.textContent);
    }

    return PART_END_RE.test(span.textContent) && CAPITAL_START_RE.test(following.textContent);
}

// Returns what each <span> of the document needs, in the order of the document. hasLostSpaces
// tells that the book writes some spaces only in its style sheet.
function planSpans(root, styleEngine, hasLostSpaces) {
    const readBlock = createBlockReader(styleEngine);

    return Array.from(root.querySelectorAll("span")).map((span) => {
        if (span.textContent.trim() === "") return { isItalic: false, isBold: false, hasSpace: false };

        const style = styleEngine.styleOf(span);
        const parentStyle = styleEngine.styleOf(span.parentNode);
        const block = readBlock(span);

        return {
            isItalic: isItalic(style) && !isItalic(parentStyle) && !block.isItalic && !hasTag(span, "em, i"),
            isBold: isBold(style) && !isBold(parentStyle) && !block.isBold && !hasTag(span, "strong, b"),
            hasSpace: hasLostSpaces && isSpaceLost(span, block.texts, styleEngine),
        };
    });
}

const openTag = ({ isItalic: italic, isBold: bold }, attributes) => {
    if (italic && bold) return `<strong${attributes}><em>`;
    if (bold) return `<strong${attributes}>`;

    return italic ? `<em${attributes}>` : `<span${attributes}>`;
};

const closeTag = ({ isItalic: italic, isBold: bold, hasSpace }) => {
    const space = hasSpace ? " " : "";

    if (italic && bold) return `</em></strong>${space}`;
    if (bold) return `</strong>${space}`;

    return `${italic ? "</em>" : "</span>"}${space}`;
};

function repairDocument({ document, root }, styleEngine, hasLostSpaces) {
    const plans = planSpans(root, styleEngine, hasLostSpaces);
    const opened = [...document.html.matchAll(SPAN_TAG_RE)].filter(([, slash]) => slash === "");

    // The text and the parsed tree must show the same tags.
    if (opened.length !== plans.length || !plans.some((plan) => plan.isItalic || plan.isBold || plan.hasSpace)) {
        return { document, addedSpaces: 0 };
    }

    const waiting = [...plans];
    const stack = [];
    const html = document.html.replace(SPAN_TAG_RE, (tag, slash, attributes) => {
        if (slash) return stack.length > 0 ? closeTag(stack.pop()) : tag;

        const plan = waiting.shift();

        if (attributes.endsWith("/")) return tag;

        stack.push(plan);

        return openTag(plan, attributes);
    });

    return {
        document: {
            ...document,
            html: [...MERGES, ...EMPTY_EMPHASIS].reduce((text, pattern) => text.replace(pattern, "$1"), html),
        },
        addedSpaces: plans.filter((plan) => plan.hasSpace).length,
    };
}

export function repairText(documents, styleEngine, report) {
    const parsed = documents.map((document) => ({ document, root: parseHtmlRoot(document.html) }));
    const spacedLetters = parsed.flatMap(({ root }) =>
        Array.from(root.querySelectorAll("span")).filter((span) => isSpaced(span, styleEngine)),
    );
    const hasLostSpaces = spacedLetters.length >= MIN_SPACED_LETTERS;
    const repaired = parsed.map((item) => repairDocument(item, styleEngine, hasLostSpaces));

    report.added_spaces = repaired.reduce((sum, { addedSpaces }) => sum + addedSpaces, 0);

    return repaired.map(({ document }) => document);
}
