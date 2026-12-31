import { posix } from "node:path";
import TurndownService from "turndown";

const NOTE_CONTAINER = /(note|ntb|ntf)/i;
const DEFINITION_TERMS = /^(DT|LI|TH|TD)$/;
const LABEL_CLEANUP = /(<p\b[^>]*>)\s*\.\s*/i;

const resolveReference = (document, href) => {
    if (!href) return null;
    const index = href.indexOf("#");
    if (index < 0) return null;
    const anchor = href.slice(index + 1);
    if (!anchor) return null;
    const file = href.slice(0, index);
    const target = file ? posix.normalize(posix.join(posix.dirname(document), decodeURIComponent(file))) : document;
    return { document: target, anchor };
};

const targetKey = (document, anchor) => `${document}#${anchor}`;

const linkOf = (element) => {
    if (element.href) return { href: element.href, node: element.node };
    let sibling = element.node.nextSibling;
    while (sibling) {
        if (sibling.nodeName === "A" && sibling.getAttribute("href")) {
            return { href: sibling.getAttribute("href"), node: sibling };
        }
        sibling = sibling.nextSibling;
    }
    return null;
};

const captureDocument = (document, html) => {
    const service = new TurndownService({
        headingStyle: "atx",
        codeBlockStyle: "fenced",
        bulletListMarker: "-",
    });
    service.remove(["script", "style"]);

    const elements = [];
    service.addRule("captureIdentifiers", {
        filter: (node) => typeof node.getAttribute === "function" && Boolean(node.getAttribute("id")),
        replacement: (content, node) => {
            elements.push({
                id: node.getAttribute("id"),
                href: node.getAttribute("href"),
                node,
                document,
            });
            return content;
        },
    });

    service.turndown(html);
    return elements;
};

const escapeText = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const plainText = (html) =>
    html
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();

const elementClass = (node) => (node.getAttribute ? node.getAttribute("class") : null) ?? "";

const backLinkMatches = (element, reference) => {
    const candidates = [];
    if (element.href) candidates.push(element.href);
    if (element.node.querySelectorAll) {
        for (const anchor of element.node.querySelectorAll("a[href]")) {
            candidates.push(anchor.getAttribute("href"));
        }
    }
    let sibling = element.node.nextSibling;
    while (sibling) {
        if (sibling.nodeName === "A" && sibling.getAttribute("href")) {
            candidates.push(sibling.getAttribute("href"));
        }
        sibling = sibling.nextSibling;
    }
    return candidates.some((href) => {
        const resolved = resolveReference(element.document, href);
        return resolved && targetKey(resolved.document, resolved.anchor) === reference;
    });
};

const followingSiblings = (node) => {
    const parts = [];
    let sibling = node.nextSibling;
    while (sibling) {
        if (sibling.nodeType === 1) parts.push(sibling.outerHTML);
        else if (sibling.nodeType === 3 && sibling.textContent.trim()) parts.push(escapeText(sibling.textContent));
        sibling = sibling.nextSibling;
    }
    return parts.join("");
};

const backLinkOf = (node) => {
    if (node.getAttribute("href")) return node;
    let sibling = node.nextSibling;
    while (sibling) {
        if (sibling.nodeName === "A" && sibling.getAttribute("href")) return sibling;
        sibling = sibling.nextSibling;
    }
    return null;
};

const noteContainer = (block) => {
    const parent = block?.parentNode;
    if (parent && parent.nodeType === 1 && NOTE_CONTAINER.test(elementClass(parent))) return parent;
    return null;
};

const blockOf = (node) => {
    const parent = node.parentNode;
    return parent && parent.nodeType === 1 ? parent : node;
};

// Returns the other paragraphs and tables of a note, or null when the container holds
// several notes.
const restOfNote = (block, container) => {
    if (!container) return "";
    const others = [...container.querySelectorAll("[id]")].filter((node) => !block.contains(node));
    const isShared = others.some((node) => node.nodeName === "A" || NOTE_CONTAINER.test(node.getAttribute("id")));

    return isShared ? null : followingSiblings(block);
};

const anchorDefinition = (element) => {
    const backLink = backLinkOf(element.node);
    const block = blockOf(element.node);
    const container = noteContainer(block);
    const rest = restOfNote(block, container);
    let html = backLink ? followingSiblings(backLink) : "";
    let definition = null;

    if (plainText(html) === "" && !/<img\b/i.test(html)) {
        const parent = element.node.parentNode;
        const next = parent?.nextElementSibling;
        if (next && DEFINITION_TERMS.test(parent.nodeName)) {
            html = next.outerHTML;
            definition = next.nodeName;
        }
    } else if (rest) {
        html = `<p>${html}</p>${rest}`;
    }

    return { html, removal: container && rest !== null ? container : block, contains: element.id, definition };
};

const containerDefinition = (element) => {
    const outer = element.node.outerHTML;
    const backLink = element.node.querySelector ? element.node.querySelector("a[href]") : null;
    let html = outer;
    if (backLink) {
        html = outer.replace(backLink.outerHTML, "").replace(LABEL_CLEANUP, "$1");
    }
    return { html, removal: element.node, contains: null };
};

// A note block is found by its own identifier when it carries one, or by the
// anchor it contains otherwise. CSS classes are not used: a generic class such
// as "p5" would remove every paragraph of the book.
const removalInfo = (document, node, contains) => ({
    document,
    id: node.getAttribute("id") ?? null,
    contains: contains ? { id: contains, nodeName: node.nodeName } : null,
});

export const collectFootnotes = ({ documents }) => {
    const elements = [];
    for (const { href, html } of documents) {
        elements.push(...captureDocument(href, html));
    }
    for (const [order, element] of elements.entries()) {
        element.order = order;
    }

    const targets = new Map();
    for (const element of elements) {
        const key = targetKey(element.document, element.id);
        if (!targets.has(key)) targets.set(key, element);
    }

    const references = new Map();
    const removals = [];
    for (const element of elements) {
        if (element.node.nodeName !== "A" || !element.id) continue;
        const link = linkOf(element);
        if (!link) continue;
        const resolved = resolveReference(element.document, link.href);
        if (!resolved) continue;
        const target = targets.get(targetKey(resolved.document, resolved.anchor));
        if (!target) continue;
        if (!(element.order < target.order)) continue;
        if (!backLinkMatches(target, targetKey(element.document, element.id))) continue;

        const isContainer = target.node.nodeName !== "A";
        const { html, removal, contains, definition } = isContainer
            ? containerDefinition(target)
            : anchorDefinition(target);
        if (plainText(html) === "" && !/<img\b/i.test(html)) continue;

        const label = plainText(link.node.textContent).replace(/[[\]]/g, "").trim() || element.id;
        references.set(link.href, { label, definitionHtml: html });
        if (removal) removals.push(removalInfo(target.document, removal, contains));
        // The text of the note is in the next element: <dt>1</dt><dd>The note</dd>.
        if (definition) {
            removals.push({
                document: target.document,
                id: null,
                contains: { id: contains, nodeName: definition, isNext: true },
            });
        }
    }

    return { references, removals };
};

export const createFootnoteTracker = (references) => {
    const assigned = new Map();
    const used = [];
    const keyOf = (node) => node.getAttribute?.("href") ?? null;

    return {
        has: (node) => references.has(keyOf(node)),
        // The numbers start at 1 in each section.
        resolve: (node) => {
            const key = keyOf(node);

            if (!assigned.has(key)) {
                const label = String(used.length + 1);
                assigned.set(key, label);
                used.push({ label, definitionHtml: references.get(key).definitionHtml });
            }

            return assigned.get(key);
        },
        used,
    };
};

const parentOfType = (node, nodeName) => {
    let current = node.parentNode;
    while (current && current.nodeType === 1) {
        if (current.nodeName === nodeName) return current;
        current = current.parentNode;
    }
    return null;
};

const attributeId = (value) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

// The text of a note becomes a Markdown footnote in the section that calls it. So this
// removes the note from its first place, also when it is in a section for the notes.
export const footnoteRemover = (removals) => {
    const byDocument = new Map();
    for (const removal of removals) {
        let entry = byDocument.get(removal.document);
        if (!entry) {
            entry = { ids: new Set(), anchors: [] };
            byDocument.set(removal.document, entry);
        }
        if (removal.id) entry.ids.add(removal.id);
        if (removal.contains) entry.anchors.push(removal.contains);
    }
    return (document) => {
        const entry = byDocument.get(document);
        if (!entry) return undefined;
        return (node) => {
            const id = node.getAttribute?.("id");
            if (id && entry.ids.has(id)) return true;
            if (!node.querySelector) return false;
            return entry.anchors.some(({ id: anchorId, nodeName, isNext }) => {
                if (node.nodeName !== nodeName) return false;
                if (isNext) {
                    return Boolean(node.previousElementSibling?.querySelector(`[id="${attributeId(anchorId)}"]`));
                }
                const target = node.querySelector(`[id="${attributeId(anchorId)}"]`);
                return Boolean(target) && parentOfType(target, nodeName) === node;
            });
        };
    };
};
