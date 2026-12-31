// Repairs the table of contents of an EPUB file before the split into sections.

import { flattenToc } from "../book/files.js";
import { plainText } from "./html.js";
import { anchorOffset, isHeadingOnly } from "./sections.js";
import { enrichTitles, extractLead, isNumericTitle } from "./title.js";

const MAX_TITLE_LENGTH = 150;
const NOTE_CALL_RE = /\s*\[\d{1,3}\]\s*$/u;
const NUMBER_TITLE_RE =
    /^(?:(?:chap(?:ter|itre)?|book|livre|part(?:ie)?|section|tome|volume)\.?\s+)?(?:\d+|[ivxlcdm]+)\s*[.:—-]*$/iu;

const fileOf = (node) => node.href.split("#")[0];
const anchorOf = (node) => node.href.split("#")[1] ?? "";
const withChildren = (node, children) => {
    const { children: _, ...entry } = node;

    return children.length > 0 ? { ...entry, children } : entry;
};

function bodyStart(html) {
    const body = /<body\b[^>]*>/iu.exec(html);

    return body ? body.index + body[0].length : 0;
}

const startOf = (node, html) => (anchorOf(node) ? anchorOffset(html, anchorOf(node)) : bodyStart(html));

// The children of an entry without title take its place.
const dropUntitled = (nodes) =>
    nodes.flatMap((node) => {
        const children = dropUntitled(node.children ?? []);

        return node.title.trim() && node.href ? withChildren(node, children) : children;
    });

// Adds the chapters that the table of contents forgets. When most files have an entry, a
// file with subtitles only must have a title above them.
function addMissingChapters(nodes, htmlOf, report) {
    const all = flattenToc(nodes);
    const known = new Set(all.filter((node) => !anchorOf(node)).map(fileOf));
    const files = new Set(all.map(fileOf));

    if (known.size <= files.size / 2) return nodes;

    return nodes.flatMap((node) => {
        const file = fileOf(node);

        if (known.has(file)) return [node];

        known.add(file);

        const html = htmlOf(file);
        const before = html.slice(bodyStart(html), startOf(node, html));
        const title = before
            .split(/<\/(?:p|div|h[1-6])>/iu)
            .map(plainText)
            .find(Boolean);

        if (!title || title.length > MAX_TITLE_LENGTH) return [node];

        report.added_chapters.push(title);

        return [{ title, href: file }, node];
    });
}

// A subtitle in the file of a chapter goes under this chapter.
function nestSubtitles(nodes) {
    const result = [];

    for (const node of nodes) {
        const last = result.at(-1);

        if (last && !anchorOf(last) && anchorOf(node) && fileOf(node) === fileOf(last)) {
            last.children = [...(last.children ?? []), node];
        } else {
            result.push(withChildren(node, nestSubtitles(node.children ?? [])));
        }
    }

    return result;
}

// "Chapter I" takes the title below it, when the book has no text between them.
const mergeNumbers = (nodes, htmlOf) =>
    nodes.map((node) => {
        const [first, ...others] = node.children ?? [];
        const html = first ? htmlOf(fileOf(node)) : "";
        const canMerge =
            first &&
            !first.children &&
            NUMBER_TITLE_RE.test(node.title) &&
            fileOf(first) === fileOf(node) &&
            isHeadingOnly(html.slice(startOf(node, html), startOf(first, html)));

        if (!canMerge) return withChildren(node, mergeNumbers(node.children ?? [], htmlOf));

        const title = `${node.title.replace(/[\s.:—-]+$/u, "")} - ${first.title}`;

        return withChildren({ ...node, title }, mergeNumbers(others, htmlOf));
    });

// A numbered paragraph can start with a title in bold: "12. The title. The text".
function findLeads(nodes, htmlOf) {
    const entries = flattenToc(nodes);
    const leads = new Map();

    entries.forEach((node, index) => {
        if (!isNumericTitle(node.title)) return;

        const html = htmlOf(fileOf(node));
        const next = entries[index + 1];
        const end = next && fileOf(next) === fileOf(node) ? startOf(next, html) : html.length;
        const lead = extractLead(html.slice(startOf(node, html), end), node.title);

        if (lead) leads.set(node.href, lead);
    });

    return leads;
}

const mapTitles = (nodes, change) =>
    nodes.map((node) => withChildren({ ...node, title: change(node.title) }, mapTitles(node.children ?? [], change)));

export function repairToc(toc, documents, report) {
    const html = new Map(documents.map((document) => [document.href, document.html]));
    const htmlOf = (file) => html.get(file) ?? "";
    let nodes = dropUntitled(toc);

    nodes = nestSubtitles(addMissingChapters(nodes, htmlOf, report));
    nodes = mergeNumbers(nodes, htmlOf);
    nodes = enrichTitles(nodes, findLeads(nodes, htmlOf)).toc;

    return mapTitles(nodes, (title) => title.replace(NOTE_CALL_RE, ""));
}
