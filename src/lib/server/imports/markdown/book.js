import { posix } from "node:path";
import * as yaml from "js-yaml";

import { convertBulletParagraphsToLists } from "./bullet-lists.js";
import { createFootnoteTracker, collectFootnotes, footnoteRemover } from "./footnotes.js";
import { htmlToMarkdown } from "./html-to-markdown.js";
import { directoryPathsOf, splitIntoSections, stripLeadingTitle, stripRepeatedTitle } from "./sections.js";
import {
    analyzeSectionStructure,
    collectCssTexts,
    computeBaseline,
    createStructureState,
    finalizeSectionStructure,
    parseHtmlRoot,
} from "./structure.js";
import { createStyleEngine } from "./styles.js";

const MARKDOWN_SCHEMA_VERSION = 1;
const DEFAULT_MAX_LINE_LENGTH = 120;

const clampHeadingLevel = (level) => Math.max(1, Math.min(6, level));

const sectionAnchor = (entry) => {
    const index = entry.href.indexOf("#");
    return index < 0 ? "" : entry.href.slice(index + 1);
};

const sectionTitle = (entry) => entry.title.replace(/\s+/g, " ").trim();

const minimumHeadingLevel = (html) => {
    const levels = [...html.matchAll(/<h([1-6])\b/gi)].map((match) => Number(match[1]));
    return levels.length > 0 ? Math.min(...levels) : 1;
};

const headingLevelResolver = (entriesByAnchor, sectionDepth, html) => {
    const minNativeLevel = minimumHeadingLevel(html);

    return (node) => {
        let current = node;
        while (current?.nodeName) {
            const id = current.getAttribute ? current.getAttribute("id") : null;
            const entry = id ? entriesByAnchor.get(id) : null;
            if (entry) return clampHeadingLevel(1 + (entry.depth - sectionDepth));
            current = current.parentNode;
        }
        const nativeLevel = Number(node.nodeName.slice(1));
        return clampHeadingLevel(2 + nativeLevel - minNativeLevel);
    };
};

const imageResolver = (book, images) => (src) => {
    const path = posix.join(book.opfDir ?? "", decodeURIComponent(src));
    if (!book.entries?.[path]) return null;
    if (!images.has(src)) {
        const name = posix.basename(src);
        const taken = new Set(images.values());
        images.set(src, taken.has(name) ? `${taken.size}-${name}` : name);
    }
    return `images/${images.get(src)}`;
};

const frontmatterFor = (entry, source) => ({
    epub_to_markdown_schema: MARKDOWN_SCHEMA_VERSION,
    title: entry.title,
    path: entry.path,
    href: entry.href,
    source,
});

const indentContinuation = (text) =>
    text
        .split("\n")
        .map((line, index) => (index === 0 || line === "" ? line : `    ${line}`))
        .join("\n");

export const relativeOutputPath = (entry, directoryPaths) =>
    directoryPaths.has(entry.path) ? `${entry.path}/00-index.md` : `${entry.path}.md`;

function markdownFile(entry, markdown, source) {
    const frontmatter = yaml.dump(frontmatterFor(entry, source), { lineWidth: -1, noRefs: true });

    return `---\n${frontmatter}---\n\n${markdown}\n`;
}

export function readMarkdownOptions(config) {
    const maxSplitDepth = config?.max_split_depth;

    if (!Number.isInteger(maxSplitDepth) || maxSplitDepth < 1) {
        throw new Error("config.yaml: max_split_depth must be a positive integer");
    }

    const maxLineLength = config?.max_line_length ?? DEFAULT_MAX_LINE_LENGTH;

    if (!Number.isInteger(maxLineLength) || maxLineLength < 0) {
        throw new Error("config.yaml: max_line_length must be a non-negative integer");
    }

    return { maxSplitDepth, maxLineLength };
}

const stripSection = (section, entriesByAnchor) =>
    stripRepeatedTitle(
        stripLeadingTitle(section.html, sectionAnchor(section.entry), entriesByAnchor),
        section.entry.title,
    ).html;

// Converts the source documents into sections and prepares the DOM that the
// converter turns into Markdown. The DOM is kept so a later step can apply
// structure roles resolved by the LLM fallback without converting twice.
export function prepareBookMarkdown({ book, config, toc, sourceFileName, analyzeStructure = true }) {
    const { maxSplitDepth, maxLineLength } = readMarkdownOptions(config);
    const documents = book.spineHrefs.map((href) => ({
        href,
        html: book.readText(href),
    }));
    const { sections, entriesByAnchor, indexEntries } = splitIntoSections({
        toc,
        maxSplitDepth,
        documents,
        endAnchor: book.endAnchor,
    });
    const footnotes = collectFootnotes({ documents });
    const removeElementsFor = footnoteRemover(footnotes.removals);
    const directoryPaths = directoryPathsOf(sections);
    const isEpub = book.kind === "epub" && analyzeStructure !== false;
    const styleEngine = isEpub ? createStyleEngine(collectCssTexts(book, documents)) : null;
    const structureState = createStructureState();
    const preparedSections = sections.map((section) => {
        const documentKey = section.entry.href.split("#")[0];
        const strippedHtml = stripSection(section, entriesByAnchor);

        return {
            entry: section.entry,
            documentKey,
            strippedHtml,
            isExcluded: removeElementsFor(documentKey),
            root: isEpub ? parseHtmlRoot(strippedHtml) : null,
        };
    });
    const baseline = isEpub
        ? computeBaseline(
              preparedSections.map((section) => ({ root: section.root, isExcluded: section.isExcluded })),
              styleEngine,
          )
        : null;

    if (isEpub) {
        for (const section of preparedSections) {
            analyzeSectionStructure({
                root: section.root,
                sectionTitle: sectionTitle(section.entry),
                href: section.entry.href,
                styleEngine,
                baseline,
                isExcluded: section.isExcluded,
                state: structureState,
            });
        }
    }

    return {
        kind: book.kind,
        book,
        sourceFileName,
        toc,
        maxLineLength,
        directoryPaths,
        entriesByAnchor,
        footnotes,
        preparedSections,
        indexEntries,
        styleEngine,
        baseline,
        structureState,
    };
}

export function convertPreparedBook(prepared, options = {}) {
    const {
        kind,
        book,
        sourceFileName,
        maxLineLength,
        directoryPaths,
        entriesByAnchor,
        footnotes,
        preparedSections,
        indexEntries,
        styleEngine,
        baseline,
        structureState,
    } = prepared;
    const images = new Map();
    const files = [];

    if (styleEngine && !prepared.structureFinalized) {
        for (const section of preparedSections) {
            finalizeSectionStructure({
                root: section.root,
                roles: options.roles ?? null,
                styleEngine,
                baseline,
                diagnostics: structureState.diagnostics,
            });
        }
        prepared.structureFinalized = true;
    }

    for (const section of preparedSections) {
        if (section.root) {
            convertBulletParagraphsToLists(section.root);
        }

        const resolveImage = imageResolver(book, images);
        const footnoteTracker = createFootnoteTracker(footnotes.references);
        const body = htmlToMarkdown(section.root ?? section.strippedHtml, {
            headingLevel: headingLevelResolver(entriesByAnchor, section.entry.depth, section.strippedHtml),
            imageResolver: resolveImage,
            maxLineLength,
            footnotes: footnoteTracker,
            removeElements: section.isExcluded,
        });
        const definitions = footnoteTracker.used.map(({ label, definitionHtml }) => {
            const content = htmlToMarkdown(definitionHtml, {
                imageResolver: resolveImage,
                maxLineLength: 0,
            }).replace(/^\.\s+/, "");

            return `[^${label}]: ${indentContinuation(content)}`;
        });
        let markdown = `# ${sectionTitle(section.entry)}\n\n${body}`.trimEnd();

        if (definitions.length > 0) {
            markdown += `\n\n${definitions.join("\n\n")}`;
        }

        files.push({
            path: relativeOutputPath(section.entry, directoryPaths),
            entry: section.entry,
            content: markdownFile(section.entry, markdown, sourceFileName),
        });
    }

    for (const entry of indexEntries) {
        files.push({
            path: `${entry.path}/00-index.md`,
            entry,
            content: markdownFile(entry, `# ${sectionTitle(entry)}`, sourceFileName),
        });
    }

    return {
        kind,
        files,
        images: [...images].map(([src, name]) => ({
            src,
            name,
            bytes: book.readBytes(src),
        })),
        tocEntries: countTocEntries(prepared.toc),
        structure: {
            ...structureState.diagnostics,
            candidates: structureState.candidates.length,
        },
    };
}

// Converts one in-memory book into its Markdown files and extracted images.
// The deterministic conversion is synchronous and pure apart from calling the
// book reader, so tests compare its output with the CLI corpus fixtures.
export function convertBookToMarkdown(args) {
    return convertPreparedBook(prepareBookMarkdown(args));
}

function countTocEntries(nodes) {
    return (nodes ?? []).reduce((total, node) => total + 1 + countTocEntries(node.children), 0);
}
