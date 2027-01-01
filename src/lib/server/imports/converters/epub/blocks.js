// Lists the blocks of an EPUB book for the model, and writes their roles in the HTML.

import { convertRunToList } from "./bullet-lists.js";
import {
    clearVisualRole,
    HEADING_ROLE_ATTRIBUTE,
    isSkippedElement,
    isVisualRole,
    ROLE_ATTRIBUTE,
    VISUAL_ATTRIBUTE,
} from "./structure.js";

const LABEL_ATTRIBUTE = "data-md-label";
const HEADING_TAG_RE = /^H[1-6]$/u;
const INNER_BLOCKS = "address, blockquote, div, dl, figure, h1, h2, h3, h4, h5, h6, ol, p, pre, section, table, ul";
const MAX_HEADING_LENGTH = 200;
const MAX_TEXT_LENGTH = 240;
// A lower-case Roman number is a page number. "I" alone can be the title of a part.
const PAGE_NUMBER_RE = /^[\s\-–—[(]*(?:\d{1,4}|[ivxlc]{1,8})[\s\-–—\])]*$/u;
const NOTE_MARK_RE = /^[\s[(]*(?:[\p{L}\d]{1,4}|\*+|†)[\s.\])]*$/u;
const BOLD_WEIGHT = 600;
const MAX_EXAMPLES = 5;

const textOf = (element) => element.textContent.replace(/\s+/gu, " ").trim();
const childrenOf = (element) => Array.from(element.children ?? []);
const clip = (text) =>
    text.length <= MAX_TEXT_LENGTH ? text : `${text.slice(0, 160).trimEnd()} … ${text.slice(-60).trimStart()}`;
const textNodesOf = (node) =>
    node.nodeType === 3 ? [node] : Array.from(node.childNodes ?? []).flatMap((child) => textNodesOf(child));

// Returns the value that covers the most letters.
function dominant(items, valueOf) {
    const weights = items.reduce(
        (counts, item) => counts.set(valueOf(item), (counts.get(valueOf(item)) ?? 0) + item.weight),
        new Map(),
    );

    return [...weights].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
}

const ancestorsOf = (element) =>
    element?.nodeType === 1 && element.nodeName !== "X-MD-ROOT" ? [element, ...ancestorsOf(element.parentNode)] : [];

// Measures a block from the style of its letters. In many books, the <p> has no style and its
// <span> has all of it.
function measure(element, styleEngine) {
    const texts = textNodesOf(element)
        .map((node) => ({ style: styleEngine.styleOf(node.parentNode), weight: node.textContent.trim().length }))
        .filter(({ weight }) => weight > 0);
    const boxes = ancestorsOf(element).map((node) => styleEngine.styleOf(node));
    const sum = (valueOf) => boxes.reduce((total, style) => total + valueOf(style), 0);

    return {
        align: styleEngine.styleOf(element).textAlign,
        left: sum((style) => style.marginLeft + style.paddingLeft),
        right: sum((style) => style.marginRight + style.paddingRight),
        size: dominant(texts, ({ style }) => style.fontSize),
        isBold: dominant(texts, ({ style }) => style.fontWeight >= BOLD_WEIGHT),
        isItalic: dominant(texts, ({ style }) => style.fontStyle === "italic"),
        isCapitals: dominant(texts, ({ style }) => style.textTransform === "uppercase"),
        hasBox: boxes.some((style) => style.hasBox),
    };
}

const round = (value) => Math.round(value * 10) / 10;

// Writes in words how a block differs from the ordinary paragraphs.
function describe(measures, baseline) {
    const left = round((measures.left - baseline.left) / baseline.size);
    const right = round((measures.right - baseline.right) / baseline.size);
    const size = Math.round((measures.size / baseline.size) * 100) / 100;

    return [
        ["center", "right"].includes(measures.align) && measures.align !== baseline.align && `align ${measures.align}`,
        Math.abs(left) >= 0.5 && `left margin ${left}em`,
        Math.abs(right) >= 0.5 && `right margin ${right}em`,
        Math.abs(size - 1) >= 0.04 && `font size ${size}`,
        measures.isBold !== baseline.isBold && (measures.isBold ? "bold" : "not bold"),
        measures.isItalic !== baseline.isItalic && (measures.isItalic ? "italic" : "not italic"),
        measures.isCapitals && "capitals",
        measures.hasBox && "box",
    ]
        .filter((part) => Boolean(part))
        .join(", ");
}

// Returns the blocks of one section, in reading order. A heading that the tags or the class
// names already give has no element: the model reads it, but it gives it no role.
function listSectionBlocks({ root, isNote }, styleEngine) {
    const visit = (element) => {
        if (isSkippedElement(element, { styleEngine, isExcluded: isNote })) return [];

        const isHeading =
            HEADING_TAG_RE.test(element.nodeName) ||
            (element.hasAttribute(HEADING_ROLE_ATTRIBUTE) && !isVisualRole(element));

        if (isHeading) return textOf(element) ? [{ element: null, text: textOf(element) }] : [];
        if (element.nodeName === "BLOCKQUOTE") return [];
        if (element.hasAttribute(ROLE_ATTRIBUTE) && !isVisualRole(element)) return [];

        const isBlock =
            element.nodeName === "P" || (element.nodeName === "DIV" && !element.querySelector(INNER_BLOCKS));

        if (!isBlock) return childrenOf(element).flatMap((child) => visit(child));
        if (!textOf(element)) return [];

        return [
            {
                element,
                text: clip(textOf(element)),
                className: element.getAttribute("class") ?? "",
                measures: measure(element, styleEngine),
            },
        ];
    };

    return childrenOf(root).flatMap((child) => visit(child));
}

// Returns a list of { title, blocks }, one for each section.
export function listBlocks(sections, styleEngine) {
    const chapters = sections.map((section) => ({
        title: section.node.title,
        blocks: listSectionBlocks(section, styleEngine),
    }));
    const measured = chapters
        .flatMap(({ blocks }) => blocks)
        .filter(({ element }) => element)
        .map(({ element, measures }) => ({ measures, weight: textOf(element).length }));

    if (measured.length === 0) return chapters;

    const baseline = JSON.parse(dominant(measured, ({ measures }) => JSON.stringify(measures)));

    return chapters.map(({ title, blocks }) => ({
        title,
        blocks: blocks.map(({ measures, ...block }) =>
            block.element ? { ...block, style: describe(measures, baseline) } : block,
        ),
    }));
}

const headingLevelOf = (role) => Number(/^heading_(\d)$/u.exec(role)?.[1] ?? 0);
const styleKey = ({ style, className }) => JSON.stringify([style, className]);
// The italic and the class name do not make a title more or less important.
const headingKey = ({ style }) =>
    style
        .split(", ")
        .filter((part) => !part.endsWith("italic"))
        .join(", ");

// A note of the book starts with a link to its call, such as "[b.]".
function startsWithNoteLink(element) {
    const first = textNodesOf(element).find((node) => node.textContent.trim() !== "");

    return (
        ancestorsOf(first?.parentNode).some((node) => node.nodeName === "A" && node.hasAttribute("href")) &&
        NOTE_MARK_RE.test(first.textContent)
    );
}

// The code refuses a role that the text of the block contradicts.
function checkRole(block, role) {
    if (role === "page_number") return PAGE_NUMBER_RE.test(textOf(block.element)) ? role : "normal";
    // A callout is set apart by the layout. A paragraph that looks like the others is not one.
    if (role === "callout") return block.style && !startsWithNoteLink(block.element) ? role : "normal";
    if (role === "attribution") return block.element.nodeName === "P" ? role : "normal";
    if (headingLevelOf(role) > 0 || role === "pre_title") {
        return textOf(block.element).length <= MAX_HEADING_LENGTH ? role : "normal";
    }

    return role;
}

// The model reads one chapter at a time, so it can give two levels to the same style. Each
// style takes its most common level in the book.
function planHeadingLevels(roles) {
    const headings = [...roles]
        .map(([block, role]) => ({ key: headingKey(block), level: headingLevelOf(role), weight: 1 }))
        .filter(({ level }) => level > 0);

    return new Map(
        [...Map.groupBy(headings, ({ key }) => key)].map(([key, items]) => [
            key,
            dominant(items, ({ level }) => level),
        ]),
    );
}

// Cuts the titles of a section into groups. Each heading tag starts a group.
function groupTitles(root, blockOf) {
    const elements = Array.from(root.querySelectorAll("h1, h2, h3, h4, h5, h6, p, div"));

    return elements.reduce(
        (groups, element) => {
            if (HEADING_TAG_RE.test(element.nodeName) && textOf(element)) return [...groups, []];

            return blockOf.has(element) ? [...groups.slice(0, -1), [...groups.at(-1), blockOf.get(element)]] : groups;
        },
        [[]],
    );
}

// Returns a Map: block -> depth of its title below the last heading tag. The depths have no
// gap.
function planHeadingDepths(roles, sections) {
    const levels = planHeadingLevels(roles);
    const levelOf = (block) => levels.get(headingKey(block));
    const titles = new Map(
        [...roles].filter(([, role]) => headingLevelOf(role) > 0).map(([block]) => [block.element, block]),
    );

    return new Map(
        sections
            .flatMap(({ root }) => groupTitles(root, titles))
            .flatMap((blocks) => {
                const used = [...new Set(blocks.map((block) => levelOf(block)))].sort((a, b) => a - b);

                return blocks.map((block) => [block, used.indexOf(levelOf(block)) + 1]);
            }),
    );
}

// Lists the styles whose blocks have several roles. An ordinary paragraph is not in the list.
function findStyleConflicts(roles) {
    const byStyle = Map.groupBy(
        [...roles].filter(([{ style }, role]) => style !== "" && role !== "page_number"),
        ([block]) => styleKey(block),
    );

    return [...byStyle.values()].flatMap((entries) => {
        const counts = [...Map.groupBy(entries, ([, role]) => role.replace(/_\d$/u, ""))]
            .map(([role, items]) => ({ role, items }))
            .sort((a, b) => b.items.length - a.items.length);

        if (counts.length < 2) return [];

        const [{ style, className }] = entries[0];

        return {
            style,
            class: className,
            roles: Object.fromEntries(counts.map(({ role, items }) => [role, items.length])),
            examples: counts
                .slice(1)
                .flatMap(({ role, items }) => items.map(([{ text }]) => `${role}: ${text}`))
                .slice(0, MAX_EXAMPLES),
        };
    });
}

const nextElementOf = (element) => {
    let sibling = element.nextSibling;

    while (sibling && sibling.nodeType !== 1) sibling = sibling.nextSibling;

    return sibling;
};

// Returns the groups of neighbours that have this label.
function runsOf(root, label) {
    const isLabelled = (element) => element?.getAttribute(LABEL_ATTRIBUTE) === label;
    const elements = Array.from(root.querySelectorAll(`[${LABEL_ATTRIBUTE}="${label}"]`));

    return elements.reduce((runs, element) => {
        const previous = runs.at(-1)?.at(-1);

        return previous && isLabelled(previous) && nextElementOf(previous) === element
            ? [...runs.slice(0, -1), [...runs.at(-1), element]]
            : [...runs, [element]];
    }, []);
}

function wrapCallout(run) {
    const [first] = run;
    const box = first.ownerDocument.createElement("aside");

    box.setAttribute("data-callout", "encadre");
    first.parentNode.insertBefore(box, first);

    for (const element of run) box.appendChild(element);
}

// Writes the roles in the HTML of the sections. roles is the answer of findRoles().
export function applyRoles(sections, roles, { report, diagnostics }) {
    const checked = new Map([...roles].map(([block, role]) => [block, checkRole(block, role)]));
    const depths = planHeadingDepths(checked, sections);
    const countOf = (pattern) => [...checked.values()].filter((role) => pattern.test(role)).length;

    report.labelled_blocks = checked.size;
    report.style_conflicts = findStyleConflicts(checked);
    report.removed_page_numbers = [...checked].flatMap(([{ text }, role]) => (role === "page_number" ? [text] : []));
    Object.assign(diagnostics, {
        llm_quotes: countOf(/^(?:quote|attribution)$/u),
        llm_headings: countOf(/^(?:heading_\d|pre_title)$/u),
        llm_callouts: countOf(/^callout$/u),
        llm_list_items: countOf(/^list_item$/u),
        llm_normal: countOf(/^normal$/u),
    });

    const labelled = new Set([...checked.keys()].map(({ element }) => element));

    // The model decides for the blocks of this container, so the rule on its style leaves.
    for (const { root } of sections) {
        for (const container of Array.from(root.querySelectorAll(`[${VISUAL_ATTRIBUTE}]`))) {
            const inside = Array.from(container.querySelectorAll("p, div")).filter((element) => labelled.has(element));

            if (inside.length > 0) clearVisualRole(container);
        }
    }

    for (const [block, role] of checked) {
        const { element } = block;

        clearVisualRole(element);

        if (role === "page_number") element.parentNode.removeChild(element);
        else if (role === "quote") element.setAttribute(ROLE_ATTRIBUTE, "quote");
        else if (role === "attribution") element.setAttribute(ROLE_ATTRIBUTE, "quote-source");
        else if (role === "pre_title") element.setAttribute(HEADING_ROLE_ATTRIBUTE, "under-1");
        else if (headingLevelOf(role) > 0) {
            element.setAttribute(HEADING_ROLE_ATTRIBUTE, `under-${depths.get(block)}`);
        } else if (role !== "normal") element.setAttribute(LABEL_ATTRIBUTE, role);
    }

    for (const { root } of sections) {
        for (const run of runsOf(root, "callout")) wrapCallout(run);
        for (const run of runsOf(root, "list_item")) convertRunToList(run);
    }
}
