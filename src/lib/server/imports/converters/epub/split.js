// Cuts the documents of an EPUB file at the entries of its table of contents.

import { countWords } from "../pdf/page-text.js";
import { bodyOf, plainText } from "./html.js";
import { anchorOffset } from "./sections.js";

const MAX_WORDS = 15000;

const hasContent = (html) => plainText(html) !== "" || /<(?:img|svg)\b/iu.test(html);
const withDepth = (nodes, depth = 1) =>
    nodes.flatMap((node) => [{ node, depth }, ...withDepth(node.children ?? [], depth + 1)]);

// Returns the entries of each document, in the order of the text.
function placeEntries(entries, documents, report) {
    const places = documents.map(({ href, html }) => {
        const start = html.indexOf(bodyOf(html).slice(0, 40));

        return entries
            .filter(({ node }) => node.href.split("#")[0] === href)
            .map((entry) => {
                const [, anchor] = entry.node.href.split("#");

                return { ...entry, start: anchor ? anchorOffset(html, anchor) : Math.max(start, 0) };
            })
            .filter(({ start: place }) => place >= 0)
            .sort((a, b) => a.start - b.start || a.depth - b.depth);
    });
    const placed = new Set(places.flat().map(({ node }) => node));

    report.missing_entries = entries.filter(({ node }) => !placed.has(node)).map(({ node }) => node.title);

    return places;
}

// Returns { sections, front }. front is the text before the first entry, such as a cover.
function cut(places, documents, isSplit) {
    const sections = [];
    let front = "";
    const append = (html) => {
        if (!hasContent(html)) return;
        if (sections.length > 0) sections.at(-1).html += html;
        else front += html;
    };

    documents.forEach(({ html }, index) => {
        const marks = places[index];
        append(bodyOf(html.slice(0, marks[0]?.start ?? html.length)));

        marks.forEach(({ node, depth, start }, position) => {
            const text = html.slice(start, marks[position + 1]?.start ?? html.length);

            if (isSplit(node)) sections.push({ node, depth, html: text });
            else append(text);
        });
    });

    return { sections, front };
}

// Each entry of the first level is a section. A very long section is cut at its own
// entries, then again when a part is still very long.
export function splitDocuments(toc, documents, report, maxWords = MAX_WORDS) {
    const entries = withDepth(toc);
    const places = placeEntries(entries, documents, report);
    const split = new Set(toc);

    for (;;) {
        const result = cut(places, documents, (node) => split.has(node));
        const long = result.sections.filter(
            ({ node, html }) => node.children && !split.has(node.children[0]) && countWords(plainText(html)) > maxWords,
        );

        if (long.length === 0) return result;

        for (const { node } of long) for (const child of node.children) split.add(child);
    }
}
