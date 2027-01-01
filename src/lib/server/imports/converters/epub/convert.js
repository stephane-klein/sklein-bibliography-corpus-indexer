// Converts an EPUB book to Markdown. The tags and the class names give a part of the
// structure. A small model labels the other blocks, one chapter at a time. Without a model,
// rules on the style of the blocks replace it.
//
// Like the PDF converter, this file does not know the disk or the command line.

import { posix } from "node:path";

import { flattenToc } from "../book/files.js";
import { Counter } from "../lib/counter.js";
import { ConversionError } from "../lib/errors.js";
import { parseHeading } from "../lib/headings.js";
import { isDigits } from "../lib/text.js";
import { countWords, markdownToText, words } from "../pdf/page-text.js";
import { headingCase, styleHeading, wordForms } from "../pdf/style.js";
import { applyRoles, listBlocks } from "./blocks.js";
import { addCalloutTitles } from "./callout-titles.js";
import { convertBulletParagraphsToLists } from "./bullet-lists.js";
import { collectFootnotes, createFootnoteTracker, footnoteRemover } from "./footnotes.js";
import { bodyOf, plainText } from "./html.js";
import { htmlToMarkdown } from "./html-to-markdown.js";
import { linkPlainNotes } from "./plain-notes.js";
import { repairText } from "./repair-text.js";
import { findRoles } from "./roles.js";
import { stripLeadingTitle, stripRepeatedTitle } from "./sections.js";
import { openEpub } from "./source.js";
import { splitDocuments } from "./split.js";
import {
    analyzeSectionStructure,
    collectCssTexts,
    computeBaseline,
    createStructureState,
    finalizeSectionStructure,
    parseHtmlRoot,
} from "./structure.js";
import { createStyleEngine } from "./styles.js";
import { repairToc } from "./toc.js";

const USELESS_TITLE_RE =
    /^(?:cover|couverture|title ?page|page de titre|copyright(?: page)?|colophon|(?:table of )?contents|table des mati[eè]res|sommaire|table|also by .*|du m[eê]me auteur|.*project gutenberg.*)[\s.:]*$/iu;
const NOTES_TITLE_RE = /^(?:end|foot)?notes?\b/iu;
// Project Gutenberg writes its licence after this line.
const LICENCE_RE = /\n[^\n]*END OF (?:THE|THIS) PROJECT GUTENBERG/u;
// A title page is a short section before the first real one.
const TITLE_PAGE_WORDS = 60;
const MAX_LISTED_WORDS = 50;

const noCache = { get: async () => undefined, set: async () => {} };

// A page number of the paper book, such as "[pg 161]".
const PAGE_NUMBER_RE = /<(span|a)\b[^>]*>\s*\[?(?:pg|page|p\.)\s*[\divxlc]+\]?\s*<\/\1>/giu;

// Two documents can both have a link to "#note1". This gives the file name to each link.
const cleanDocument = ({ href, html }) => ({
    href,
    html: html.replace(PAGE_NUMBER_RE, "").replace(/(<a\b[^>]*\bhref=["'])#/giu, `$1${posix.basename(href)}#`),
});

// wordForms() reads the text of a PDF page: one line per paragraph here, and two lines at
// each end that it does not read.
const readParagraphs = ({ html }) =>
    [
        "",
        "",
        ...bodyOf(html)
            .split(/<\/(?:p|div|li|td|h[1-6])>/iu)
            .map(plainText),
        "",
        "",
    ].join("\n");

const indent = (text) => text.replace(/\n(?=[^\n])/gu, "\n    ");

// Gives a file name to each image of the book.
function createImageStore(book) {
    const images = new Map();
    const names = new Map();

    return {
        images,
        // source is relative to the document that shows the image.
        resolveFrom: (href) => (source) => {
            const path = posix.join(posix.dirname(href), source);

            if (!names.has(path)) {
                const bytes = book.readBytes(path);
                if (!bytes) return null;

                const base = posix.basename(decodeURIComponent(source)).replace(/[^\w.-]+/gu, "-");
                const name = images.has(base) ? `${images.size}-${base}` : base;
                names.set(path, name);
                images.set(name, bytes);
            }

            return `images/${names.get(path)}`;
        },
    };
}

// The entries of the table of contents give the level of a heading. The other headings
// go under the heading above them.
function createHeadingLevel(html, depth, depthByAnchor) {
    const levels = [...html.matchAll(/<h([1-6])\b/giu)].map((match) => Number(match[1]));
    const highest = Math.min(...levels);
    let above = 1;

    return (node) => {
        for (let current = node; current?.getAttribute; current = current.parentNode) {
            const known = depthByAnchor.get(current.getAttribute("id"));

            if (known) {
                above = Math.min(6, Math.max(2, 1 + known - depth));
                return above;
            }
        }

        return Math.min(6, above + 1 + Number(node.nodeName.slice(1)) - highest);
    };
}

// Finds the note calls that stood in the title, because the title leaves the text.
function callsInTitle(section, tracker) {
    const linksOf = (html) => [...parseHtmlRoot(html).querySelectorAll("a[href]")].filter(tracker.has);
    const left = new Set(linksOf(section.text).map((link) => link.getAttribute("href")));

    return linksOf(section.html)
        .filter((link) => !left.has(link.getAttribute("href")))
        .map((link) => `[^${tracker.resolve(link)}]`)
        .join("");
}

const nodesOf = (sections) => new Set(sections.map(({ node }) => node));

const isEmptyText = (markdown) =>
    markdown.split("\n").every((line) => !line.trim() || line.trim() === "---" || parseHeading(line));

// Returns the sections to remove: the cover, the table of contents, the title pages and
// the empty lists of notes.
function findUseless(sections) {
    const isParent = ({ node }) => sections.some((other) => node.children?.includes(other.node));
    const isShort = (section) => countWords(section.markdown) < TITLE_PAGE_WORDS;
    const first = sections.findIndex((section) => !USELESS_TITLE_RE.test(section.node.title) && !isShort(section));

    return new Set(
        sections.filter(
            (section, index) =>
                USELESS_TITLE_RE.test(section.node.title) ||
                (index < first && !isParent(section)) ||
                (NOTES_TITLE_RE.test(section.node.title) && isEmptyText(section.markdown)),
        ),
    );
}

// When an entry leaves, the sections under it take its place.
const removeNodes = (nodes, useless, sections) =>
    nodes.flatMap(({ children = [], ...node }, index) => {
        const kept = removeNodes(children, useless, sections);
        const entry = { ...node, source: nodes[index] };

        if (useless.has(nodes[index])) return kept.filter(({ source }) => sections.has(source));

        return kept.length > 0 ? { ...entry, children: kept } : entry;
    });

// Tells which words of the book are in no section. The numbers of the notes change, so
// they do not count.
// The marker and the title of a callout are not words of the book at this place.
const CALLOUT_LINE_RE = /^(?:> ?)+\[![^\]\n]+\].*$/gmu;

function compareWords(documents, texts) {
    const count = (items) => new Counter(items.flatMap((text) => words(text)).filter((word) => !isDigits(word)));
    const book = count(documents.map(({ html }) => plainText(bodyOf(html))));
    const written = count(texts);
    const list = (counter) =>
        Object.fromEntries([...counter.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_LISTED_WORDS));
    const [missing, added] = [book.minus(written), written.minus(book)];

    return {
        total: book.total(),
        missing_count: missing.total(),
        added_count: added.total(),
        missing: list(missing),
        added: list(added),
    };
}

// Returns { metadata, toc, sections, images, report }. Each section is { node, markdown },
// and node is the source of one entry of toc.
export async function convertEpub(bytes, { fileName, llm = null, cache = noCache, onProgress = () => {}, checkpoint }) {
    const book = openEpub(bytes);
    const report = {
        book: fileName,
        added_chapters: [],
        missing_entries: [],
        removed_sections: [],
        linked_plain_notes: 0,
        unlinked_notes: 0,
        added_spaces: 0,
        callout_titles: [],
        role_errors: [],
        cost_usd: 0,
    };
    const cleaned = linkPlainNotes(book.documents, report).map(cleanDocument);
    const styleEngine = createStyleEngine(collectCssTexts(book, cleaned));
    const documents = repairText(cleaned, styleEngine, report);
    const forms = wordForms(documents.map(readParagraphs));
    // Each part of "Chapter I - The title" starts with a capital.
    const styleTitle = (title) =>
        title
            .split(" - ")
            .map((part) => headingCase(part, forms))
            .join(" - ");
    const repaired = repairToc(book.toc, documents, report);
    const { sections, front } = splitDocuments(repaired, documents, report);

    if (sections.length === 0) {
        throw new ConversionError("The table of contents does not match the text of the EPUB file");
    }

    // 1. The style sheet gives the role of the paragraphs.
    const { references, removals } = collectFootnotes({ documents });
    const removerOf = footnoteRemover(removals);
    const state = createStructureState();

    for (const section of sections) {
        // A section can have several documents, and the notes are often in the last one.
        const removers = section.hrefs.map((href) => removerOf(href)).filter(Boolean);

        section.isNote = (element) => removers.some((isNoteOf) => isNoteOf(element));
        section.text = stripRepeatedTitle(
            stripLeadingTitle(bodyOf(section.html), section.node.title),
            section.node.title,
        ).html;
        section.root = parseHtmlRoot(section.text);
        // A list is not a quotation, so this runs before the analysis of the styles.
        convertBulletParagraphsToLists(section.root, section.isNote);
    }

    const baseline = computeBaseline(
        sections.map(({ root, isNote }) => ({ root, isExcluded: isNote })),
        styleEngine,
    );

    for (const { root, isNote } of sections) {
        analyzeSectionStructure({
            root,
            styleEngine,
            baseline,
            isExcluded: isNote,
            state,
        });
    }

    report.unclear_blocks = state.diagnostics.ambiguous_quotes + state.diagnostics.ambiguous_headings;

    // 2. The model gives the role of each block.
    const chapters = llm ? listBlocks(sections, styleEngine) : [];
    const roles = await findRoles(chapters, {
        title: book.metadata.title,
        llm,
        cache,
        onProgress,
        checkpoint,
        report,
    });

    applyRoles(sections, roles, { report, diagnostics: state.diagnostics });
    await addCalloutTitles(sections, { title: book.metadata.title, llm, cache, onProgress, checkpoint, report });

    // 3. Each section becomes Markdown.
    onProgress({ stage: "assembly" });

    const depthByAnchor = new Map();
    const setDepths = (nodes, depth) => {
        for (const node of nodes) {
            const [, anchor] = node.href.split("#");
            if (anchor) depthByAnchor.set(anchor, depth);
            setDepths(node.children ?? [], depth + 1);
        }
    };
    setDepths(repaired, 1);

    const store = createImageStore(book);

    for (const section of sections) {
        const { root, node, depth, isNote } = section;
        const tracker = createFootnoteTracker(references);
        const imageResolver = store.resolveFrom(node.href.split("#")[0]);
        const titleCalls = callsInTitle(section, tracker);

        finalizeSectionStructure({ root, styleEngine, baseline, diagnostics: state.diagnostics });

        const body = htmlToMarkdown(root, {
            headingLevel: createHeadingLevel(section.text, depth, depthByAnchor),
            imageResolver,
            footnotes: tracker,
            removeElements: isNote,
        });
        const notes = tracker.used.map(({ label, definitionHtml }) => {
            const text = htmlToMarkdown(definitionHtml, { imageResolver });

            return `[^${label}]: ${indent(text.replace(/^\.\s+/u, ""))}`;
        });
        const end = LICENCE_RE.exec(body)?.index ?? body.length;
        const styled = body
            .slice(0, end)
            .split("\n")
            .map((line) => styleHeading(line, forms))
            .join("\n");

        section.licence = body.slice(end);
        section.markdown = [`# ${styleTitle(node.title)}${titleCalls}`, styled, ...notes].filter(Boolean).join("\n\n");
    }

    const useless = findUseless(sections);
    const kept = sections.filter((section) => !useless.has(section));
    const toc = removeNodes(repaired, nodesOf([...useless]), nodesOf(kept));

    for (const node of flattenToc(toc)) node.title = styleTitle(node.title);

    report.removed_sections = [...useless].map(({ node, markdown }) => ({
        title: node.title,
        words: countWords(markdown),
    }));
    report.front_words = countWords(plainText(front));
    report.structure = state.diagnostics;
    report.words = compareWords(documents, [
        plainText(front),
        // A removed page number is in the report, so it is not a lost word.
        ...report.removed_page_numbers,
        ...sections.map(({ markdown, licence }) =>
            markdownToText(`${markdown.replace(CALLOUT_LINE_RE, "")}\n${licence}`),
        ),
    ]);

    // An image of a removed section is not useful.
    const text = kept.map(({ markdown }) => markdown).join("\n");
    const images = new Map([...store.images].filter(([name]) => text.includes(`](images/${name}`)));

    return {
        metadata: { ...book.metadata, title: book.metadata.title || fileName.replace(/\.[^.]+$/u, "") },
        toc,
        sections: kept.map(({ node, markdown }) => ({ node, markdown })),
        images,
        report,
    };
}
