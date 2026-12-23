import { posix } from "node:path";
import * as yaml from "js-yaml";

import { createFootnoteTracker, collectFootnotes, footnoteRemover } from "./footnotes.js";
import { htmlToMarkdown } from "./html-to-markdown.js";
import { directoryPathsOf, splitIntoSections, stripLeadingTitle, stripRepeatedTitle } from "./sections.js";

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

// Converts one in-memory book into its Markdown files and extracted images.
// The function is synchronous and pure apart from calling the book reader, so
// tests compare its output with the CLI corpus fixtures.
export function convertBookToMarkdown({ book, config, toc, sourceFileName }) {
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
    const images = new Map();
    const files = [];

    for (const section of sections) {
        const documentKey = section.entry.href.split("#")[0];
        const resolveImage = imageResolver(book, images);
        const footnoteTracker = createFootnoteTracker(footnotes.references);
        const stripped = stripRepeatedTitle(
            stripLeadingTitle(section.html, sectionAnchor(section.entry), entriesByAnchor),
            section.entry.title,
        );
        const body = htmlToMarkdown(stripped.html, {
            headingLevel: headingLevelResolver(entriesByAnchor, section.entry.depth, stripped.html),
            imageResolver: resolveImage,
            maxLineLength,
            footnotes: footnoteTracker,
            removeElements: removeElementsFor(documentKey),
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
        kind: book.kind,
        files,
        images: [...images].map(([src, name]) => ({
            src,
            name,
            bytes: book.readBytes(src),
        })),
        tocEntries: countTocEntries(toc),
    };
}

function countTocEntries(nodes) {
    return (nodes ?? []).reduce((total, node) => total + 1 + countTocEntries(node.children), 0);
}
