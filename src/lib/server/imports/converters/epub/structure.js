import domino from "@mixmark-io/domino";

import { DEFAULT_STYLE } from "./styles.js";

export const ROLE_ATTRIBUTE = "data-md-role";
export const HEADING_ROLE_ATTRIBUTE = "data-md-heading-role";
export const CANDIDATE_ATTRIBUTE = "data-md-candidate-id";
export const VERSE_LINE_ATTRIBUTE = "data-md-verse-line";

const SKIPPED_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "TABLE",
    "THEAD",
    "TBODY",
    "TFOOT",
    "TR",
    "TD",
    "TH",
    "PRE",
    "CODE",
    "SVG",
    "HEAD",
    "NAV",
    "UL",
    "OL",
    "FIGURE",
    "DL",
    "DT",
    "DD",
]);

const QUOTE_TOKENS = new Set([
    "quote",
    "quotes",
    "quotation",
    "quotations",
    "citation",
    "citations",
    "cite",
    "cita",
    "citas",
    "citat",
    "zitat",
    "exer",
    "exergue",
    "exergues",
    "epigraph",
    "epigraphs",
    "epigraphe",
    "epigraphes",
    "epigrafe",
    "pullquote",
    "blockquote",
]);

const ATTRIBUTION_TOKENS = new Set([
    "author",
    "authors",
    "auteur",
    "auteurs",
    "autore",
    "autor",
    "source",
    "sources",
    "attribution",
    "byline",
    "signature",
    "signataire",
]);

const NOTE_TOKENS = new Set([
    "note",
    "notes",
    "footnote",
    "footnotes",
    "endnote",
    "endnotes",
    "ntb",
    "ntf",
    "defnotes",
]);

const TITLE_TOKENS = new Set(["tit", "title", "titre", "heading", "headline", "chapter", "chapitre"]);
const BODY_TEXT_TOKENS = new Set([
    "txt",
    "text",
    "texte",
    "body",
    "para",
    "paragraph",
    "paragraphe",
    "courant",
    "justif",
    "justify",
]);
const SUBTITLE_TOKENS = new Set(["subtitle", "subheading", "sstit", "stit"]);
const VERSE_CONTAINER_TOKENS = new Set([
    "verse",
    "verses",
    "poem",
    "poems",
    "poeme",
    "poemes",
    "poesie",
    "strophe",
    "strophes",
    "strofe",
    "strofen",
    "stroplg",
    "stanza",
    "stanzas",
]);
const VERSE_LINE_TOKENS = new Set(["vers", "verse", "verses", "verslg", "verset", "line", "ligne"]);
const HEADING_TAGS = /^H[1-6]$/;
const BLOCKED_CONTAINER_DESCENDANTS = new Set(["TABLE", "FIGURE"]);

export const createStructureDiagnostics = () => ({
    semantic_quotes: 0,
    style_quotes: 0,
    attributions: 0,
    semantic_headings: 0,
    style_headings: 0,
    ambiguous_quotes: 0,
    ambiguous_headings: 0,
    verse_blocks: 0,
    llm_quotes: 0,
    llm_headings: 0,
    llm_normal: 0,
});

export const createStructureState = () => ({
    nextCandidateId: 1,
    candidates: [],
    diagnostics: createStructureDiagnostics(),
});

const normalizeText = (value) =>
    String(value ?? "")
        .replace(/\s+/g, " ")
        .trim();

const clip = (value, maxLength) => {
    if (value.length <= maxLength) return value;

    return `${value.slice(0, maxLength - 1).trimEnd()}…`;
};

const tagOf = (element) => String(element.nodeName ?? "").toUpperCase();

const classesOf = (element) => (element.getAttribute?.("class") ?? "").split(/\s+/).filter(Boolean);

const tokenize = (value) =>
    String(value ?? "")
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);

const tokensOfElement = (element) => {
    const raw = [
        element.getAttribute?.("class"),
        element.getAttribute?.("id"),
        element.getAttribute?.("role"),
        element.getAttribute?.("epub:type"),
    ]
        .filter(Boolean)
        .join(" ");

    return new Set(tokenize(raw));
};

const parentElementOf = (element) => {
    const parent = element.parentNode;
    if (parent && parent.nodeType === 1) return parent;

    return null;
};

const firstElementChildOf = (element) => {
    for (const child of Array.from(element.childNodes ?? [])) {
        if (child.nodeType === 1) return child;
    }

    return null;
};

const nextElementOf = (element) => {
    let sibling = element.nextSibling;

    while (sibling) {
        if (sibling.nodeType === 1) return sibling;
        sibling = sibling.nextSibling;
    }

    return null;
};

const previousElementOf = (element) => {
    let sibling = element.previousSibling;

    while (sibling) {
        if (sibling.nodeType === 1) return sibling;
        sibling = sibling.previousSibling;
    }

    return null;
};

const isExcludedNode = (node, isExcluded) => Boolean(isExcluded?.(node));

const quoteSemantic = (tokens) => [...tokens].some((token) => QUOTE_TOKENS.has(token));
const attributionSemantic = (tokens) => [...tokens].some((token) => ATTRIBUTION_TOKENS.has(token));

const headingRoleForTokens = (tokens) => {
    const list = [...tokens];
    const level = list.map((token) => token.match(/^(?:niv|niveau|level)(\d+)$/)).find(Boolean);
    const isBodyText = list.some((token) => BODY_TEXT_TOKENS.has(token));

    if (level && !isBodyText) return `level-${level[1]}`;
    if (list.includes("pretitle") || (list.includes("pre") && list.some((token) => TITLE_TOKENS.has(token)))) {
        return "pre-title";
    }
    if (list.some((token) => SUBTITLE_TOKENS.has(token))) return "level-2";
    if (list.some((token) => TITLE_TOKENS.has(token))) return "level-1";

    return null;
};

const isVerseContainer = (tokens) => [...tokens].some((token) => VERSE_CONTAINER_TOKENS.has(token));
const isVerseLine = (tokens) => [...tokens].some((token) => VERSE_LINE_TOKENS.has(token));

export function collectCssTexts(book, documents) {
    const bookStyles = (book.stylesheets ?? [])
        .map((entry) => (typeof entry === "string" ? entry : (entry?.text ?? "")))
        .filter((text) => text.trim() !== "");
    const inlineStyles = documents.flatMap(({ html }) =>
        [...String(html ?? "").matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((match) =>
            match[1].replace(/<!\[CDATA\[/g, "").replace(/\]\]>/g, ""),
        ),
    );

    return [...bookStyles, ...inlineStyles];
}

export function parseHtmlRoot(html) {
    const document = domino.createDocument(
        `<html><head></head><body><x-md-root id="md-root">${String(html ?? "")}</x-md-root></body></html>`,
    );
    const root = document.getElementById("md-root");

    if (!root) {
        throw new Error("Could not parse the section HTML for structure analysis");
    }

    return root;
}

const textOf = (element) => normalizeText(element.textContent);

const hasTextElement = (element) => textOf(element) !== "";

const hasDescendantQuoteSignal = (element) => {
    for (const child of Array.from(element.children ?? [])) {
        const tag = tagOf(child);

        if (tag === "BLOCKQUOTE") return true;
        if ((tag === "DIV" || tag === "ASIDE") && quoteSemantic(tokensOfElement(child))) return true;
        if (hasDescendantQuoteSignal(child)) return true;
    }

    return false;
};

const hasDescendantTag = (element, names) => {
    for (const child of Array.from(element.children ?? [])) {
        if (names.has(tagOf(child))) return true;
        if (hasDescendantTag(child, names)) return true;
    }

    return false;
};

const hasNoteAncestor = (element) => {
    let parent = parentElementOf(element);

    while (parent) {
        const tokens = tokensOfElement(parent);
        if ([...tokens].some((token) => NOTE_TOKENS.has(token))) return true;
        parent = parentElementOf(parent);
    }

    return false;
};

const hasHeadingDescendant = (element) => {
    for (const child of Array.from(element.children ?? [])) {
        const tag = tagOf(child);

        if (HEADING_TAGS.test(tag)) return true;
        if (tag === "P" && headingRoleForTokens(tokensOfElement(child)) !== null) return true;
        if (hasHeadingDescendant(child)) return true;
    }

    return false;
};

const offsetsOf = (style, baseline) => ({
    left: Math.max(0, style.marginLeft + style.paddingLeft - baseline.marginLeft - baseline.paddingLeft),
    right: Math.max(0, style.marginRight + style.paddingRight - baseline.marginRight - baseline.paddingRight),
});

const indentationThresholds = (baseline) => ({
    strong: Math.max(16, baseline.fontSize * 1.2),
    weak: Math.max(12, baseline.fontSize * 0.75),
});

const isSmallerFont = (style, baseline) => style.fontSize <= baseline.fontSize * 0.97;
const isRightAligned = (style) => style.textAlign === "right";
const isItalic = (style) => style.fontStyle === "italic";

const describeStyle = (style, baseline) => {
    const round = (value) => Math.round(value * 100) / 100;
    const offsets = offsetsOf(style, baseline);

    return {
        margin_left_em: round(offsets.left / baseline.fontSize),
        margin_right_em: round(offsets.right / baseline.fontSize),
        font_size_ratio: round(style.fontSize / baseline.fontSize),
        font_style: style.fontStyle,
        font_weight: style.fontWeight,
        text_align: style.textAlign,
        page_break_after: style.pageBreakAfter,
    };
};

const neighborText = (element, direction) => {
    const sibling = direction === "previous" ? previousElementOf(element) : nextElementOf(element);
    if (!sibling) return "";

    const text = textOf(sibling);

    return text === "" ? "" : clip(text, 160);
};

export function computeBaseline(sectionRoots, styleEngine) {
    const signatures = new Map();
    let totalWeight = 0;

    for (const { root, isExcluded } of sectionRoots) {
        for (const paragraph of Array.from(root.querySelectorAll("p"))) {
            const style = styleEngine.styleOf(paragraph);
            const text = textOf(paragraph);

            if (style.display === "none" || text === "") continue;
            if (isExcludedNode(paragraph, isExcluded) || hasNoteAncestor(paragraph)) continue;

            const key = [
                style.textAlign,
                style.fontStyle,
                style.fontWeight,
                Math.round(style.fontSize * 10) / 10,
                Math.round(style.marginLeft * 10) / 10,
                Math.round(style.marginRight * 10) / 10,
                Math.round(style.marginTop * 10) / 10,
                Math.round(style.marginBottom * 10) / 10,
                Math.round(style.paddingLeft * 10) / 10,
                Math.round(style.paddingRight * 10) / 10,
                Math.round(style.textIndent * 10) / 10,
            ].join("|");
            const weight = Math.min(text.length, 800);
            const current = signatures.get(key);

            totalWeight += weight;
            if (current) {
                current.weight += weight;
            } else {
                signatures.set(key, { weight, style });
            }
        }
    }

    if (signatures.size === 0 || totalWeight === 0) {
        return { ...DEFAULT_STYLE };
    }

    let best = null;
    for (const entry of signatures.values()) {
        if (!best || entry.weight > best.weight) best = entry;
    }

    return { ...best.style };
}

const createCandidate = ({ element, kind, style, baseline, sectionTitle, href, state }) => {
    if (element.getAttribute?.(CANDIDATE_ATTRIBUTE)) return;

    const id = `c${state.nextCandidateId++}`;
    element.setAttribute(CANDIDATE_ATTRIBUTE, id);
    state.candidates.push({
        id,
        kind,
        tag: tagOf(element).toLowerCase(),
        classes: classesOf(element).slice(0, 8),
        text: clip(textOf(element), 300),
        style: describeStyle(style, baseline),
        context_before: neighborText(element, "previous"),
        context_after: neighborText(element, "next"),
        section_title: sectionTitle ?? "",
        href: href ?? "",
    });

    if (kind === "heading") {
        state.diagnostics.ambiguous_headings += 1;
    } else {
        state.diagnostics.ambiguous_quotes += 1;
    }
};

const markRole = (element, role) => {
    element.setAttribute(ROLE_ATTRIBUTE, role);
};

export function analyzeSectionStructure({
    root,
    sectionTitle = "",
    href = "",
    styleEngine,
    baseline,
    isExcluded,
    state,
}) {
    const thresholds = indentationThresholds(baseline);

    const markVerse = (element) => {
        markRole(element, "verse");
        const lines = Array.from(element.querySelectorAll("p"));
        const markedLines = lines.filter((line) => isVerseLine(tokensOfElement(line)));

        for (const line of markedLines.length > 0 ? markedLines : lines) {
            line.setAttribute(VERSE_LINE_ATTRIBUTE, "true");
        }

        state.diagnostics.verse_blocks += 1;
    };

    const visitChildren = (element, insideQuote) => {
        for (const child of Array.from(element.children ?? [])) {
            visitElement(child, insideQuote);
        }
    };

    const analyzeParagraph = (element, style) => {
        const text = textOf(element);
        if (text === "") return;

        const tokens = tokensOfElement(element);
        const headingRole = headingRoleForTokens(tokens);

        if (headingRole !== null) {
            element.setAttribute(HEADING_ROLE_ATTRIBUTE, headingRole);
            state.diagnostics.semantic_headings += 1;
            return;
        }

        if (quoteSemantic(tokens)) {
            markRole(element, "quote");
            state.diagnostics.semantic_quotes += 1;
            return;
        }

        if (attributionSemantic(tokens) || style.hasBox) return;

        const offsets = offsetsOf(style, baseline);
        const smaller = isSmallerFont(style, baseline);
        const italic = isItalic(style);
        const rightAligned = isRightAligned(style);
        const centered = style.textAlign === "center";
        const leftIndented = offsets.left >= thresholds.strong;
        const rightIndented = offsets.right >= thresholds.strong;
        const weaklyIndented = offsets.left >= thresholds.weak || offsets.right >= thresholds.weak;
        const bothSides = leftIndented && rightIndented;
        const indentedSmaller = (leftIndented || rightIndented) && smaller;
        const indentedItalic = (leftIndented || rightIndented) && italic && text.length >= 20;
        const rightAlignedSmaller = rightAligned && smaller && text.length >= 24;

        if (!centered && (bothSides || indentedSmaller || indentedItalic || rightAlignedSmaller)) {
            markRole(element, "quote");
            state.diagnostics.style_quotes += 1;
            return;
        }

        if (!centered && (weaklyIndented || rightAligned)) {
            createCandidate({ element, kind: "quote", style, baseline, sectionTitle, href, state });
            return;
        }

        if (text.length > 160) return;

        const larger = style.fontSize >= baseline.fontSize * 1.3;
        const boldLarger = style.fontWeight >= 700 && style.fontSize >= baseline.fontSize * 1.15 && text.length <= 80;

        if (larger || boldLarger) {
            element.setAttribute(HEADING_ROLE_ATTRIBUTE, "level-1");
            state.diagnostics.style_headings += 1;
            return;
        }

        const headingCandidate =
            style.pageBreakAfter === "avoid" ||
            style.fontWeight >= 600 ||
            style.fontSize >= baseline.fontSize * 1.1 ||
            (style.textAlign === "center" && style.fontSize >= baseline.fontSize * 1.05);

        if (headingCandidate) {
            createCandidate({ element, kind: "heading", style, baseline, sectionTitle, href, state });
        }
    };

    const visitElement = (element, insideQuote) => {
        const tag = tagOf(element);

        if (SKIPPED_TAGS.has(tag)) return;
        if (isExcludedNode(element, isExcluded)) return;
        if (hasNoteAncestor(element)) return;

        const style = styleEngine.styleOf(element);
        if (style.display === "none") return;

        if (tag === "BLOCKQUOTE") {
            visitChildren(element, true);
            return;
        }

        if (HEADING_TAGS.test(tag)) return;

        if (insideQuote) {
            if ((tag === "DIV" || tag === "ASIDE") && isVerseContainer(tokensOfElement(element))) {
                markVerse(element);
                return;
            }
            visitChildren(element, true);
            return;
        }

        if (tag === "DIV" || tag === "ASIDE") {
            const tokens = tokensOfElement(element);

            if (isVerseContainer(tokens)) {
                markVerse(element);
                return;
            }

            if (quoteSemantic(tokens)) {
                if (hasDescendantQuoteSignal(element)) {
                    visitChildren(element, false);
                    return;
                }

                markRole(element, "quote");
                state.diagnostics.semantic_quotes += 1;
                visitChildren(element, true);
                return;
            }

            if (hasTextElement(element)) {
                const offsets = offsetsOf(style, baseline);
                const smaller = isSmallerFont(style, baseline);
                const italic = isItalic(style);
                const rightAligned = isRightAligned(style);
                const centered = style.textAlign === "center";
                const leftIndented = offsets.left >= thresholds.strong;
                const rightIndented = offsets.right >= thresholds.strong;
                const weaklyIndented = offsets.left >= thresholds.weak || offsets.right >= thresholds.weak;
                const bothSides = leftIndented && rightIndented;
                const indentedSmaller = (leftIndented || rightIndented) && smaller;
                const textLength = textOf(element).length;
                const rightAlignedSmaller = rightAligned && smaller && textLength >= 24;
                const headingDescendant = hasHeadingDescendant(element);
                const blockedVisual =
                    headingDescendant ||
                    centered ||
                    style.hasBox ||
                    hasDescendantTag(element, BLOCKED_CONTAINER_DESCENDANTS);

                const strongVisual =
                    !blockedVisual &&
                    (bothSides ||
                        indentedSmaller ||
                        rightAlignedSmaller ||
                        ((leftIndented || rightIndented) && italic && textLength >= 20));

                if (strongVisual) {
                    markRole(element, "quote");
                    state.diagnostics.style_quotes += 1;
                    visitChildren(element, true);
                    return;
                }

                if (!blockedVisual && (weaklyIndented || rightAligned)) {
                    createCandidate({ element, kind: "quote", style, baseline, sectionTitle, href, state });
                }
            }

            visitChildren(element, false);
            return;
        }

        if (tag === "P") {
            analyzeParagraph(element, style);
            return;
        }

        visitChildren(element, false);
    };

    visitChildren(root, false);
}

const applyCandidateRoles = ({ root, roles, diagnostics }) => {
    if (!roles) return;

    const lookup = (id) => (roles instanceof Map ? roles.get(id) : roles[id]);

    for (const element of Array.from(root.querySelectorAll(`[${CANDIDATE_ATTRIBUTE}]`))) {
        const id = element.getAttribute(CANDIDATE_ATTRIBUTE);
        const role = lookup(id);
        if (!role) continue;

        if (role === "quote") {
            markRole(element, "quote");
            diagnostics.llm_quotes += 1;
            continue;
        }

        if (role === "attribution" && tagOf(element) === "P") {
            markRole(element, "quote-source");
            diagnostics.llm_quotes += 1;
            continue;
        }

        if (role === "pre_title") {
            element.setAttribute(HEADING_ROLE_ATTRIBUTE, "pre-title");
            diagnostics.llm_headings += 1;
            continue;
        }

        const headingMatch = role.match(/^heading_(\d+)$/);

        if (headingMatch) {
            element.setAttribute(HEADING_ROLE_ATTRIBUTE, `level-${headingMatch[1]}`);
            diagnostics.llm_headings += 1;
            continue;
        }

        if (role === "normal") {
            diagnostics.llm_normal += 1;
        }
    }
};

const startsWithAttributionDash = (text) => /^—\s*/u.test(text);

const styleDiffers = (left, right) =>
    Math.abs(left.fontSize - right.fontSize) > 0.5 ||
    left.textAlign !== right.textAlign ||
    left.fontStyle !== right.fontStyle ||
    left.fontWeight !== right.fontWeight;

const looksLikeVisualAttribution = (style, referenceStyle, baseline) => {
    const different = referenceStyle ? styleDiffers(style, referenceStyle) : true;

    if (!different) return false;

    return (
        style.textAlign === "right" ||
        style.fontSize <= (referenceStyle?.fontSize ?? baseline.fontSize) * 0.92 ||
        style.fontSize <= baseline.fontSize * 0.85
    );
};

const markSource = (element, diagnostics) => {
    if (element.getAttribute(ROLE_ATTRIBUTE) === "quote-source") return false;

    element.setAttribute(ROLE_ATTRIBUTE, "quote-source");
    diagnostics.attributions += 1;

    return true;
};

const isInsideNestedQuote = (element, container) => {
    let parent = parentElementOf(element);

    while (parent && parent !== container) {
        if (tagOf(parent) === "BLOCKQUOTE" || parent.getAttribute?.(ROLE_ATTRIBUTE) === "quote") return true;
        parent = parentElementOf(parent);
    }

    return false;
};

const markContainerAttributions = ({ container, styleEngine, baseline, diagnostics }) => {
    const paragraphs = Array.from(container.querySelectorAll("p")).filter(
        (paragraph) =>
            !isInsideNestedQuote(paragraph, container) &&
            textOf(paragraph) !== "" &&
            styleEngine.styleOf(paragraph).display !== "none",
    );

    if (paragraphs.length < 2) return;

    const last = paragraphs[paragraphs.length - 1];
    if (last.getAttribute(ROLE_ATTRIBUTE) === "quote-source") return;

    const previous = paragraphs[paragraphs.length - 2];
    const lastStyle = styleEngine.styleOf(last);
    const previousStyle = styleEngine.styleOf(previous);
    const text = textOf(last);

    if (
        attributionSemantic(tokensOfElement(last)) ||
        startsWithAttributionDash(text) ||
        looksLikeVisualAttribution(lastStyle, previousStyle, baseline)
    ) {
        markSource(last, diagnostics);
    }
};

const isQuoteContainer = (element) =>
    tagOf(element) === "BLOCKQUOTE" || (tagOf(element) !== "P" && element.getAttribute?.(ROLE_ATTRIBUTE) === "quote");

const isQuoteParagraph = (element) => tagOf(element) === "P" && element.getAttribute?.(ROLE_ATTRIBUTE) === "quote";

const isQuoteSource = (element) => tagOf(element) === "P" && element.getAttribute?.(ROLE_ATTRIBUTE) === "quote-source";

const looksLikeAttributionSibling = ({ element, referenceStyle, styleEngine, baseline }) => {
    if (tagOf(element) !== "P" || textOf(element) === "") return false;

    const tokens = tokensOfElement(element);
    const text = textOf(element);

    if (attributionSemantic(tokens) || startsWithAttributionDash(text)) return true;

    return looksLikeVisualAttribution(styleEngine.styleOf(element), referenceStyle, baseline);
};

const isInsideQuoteContainer = (element) => {
    let parent = parentElementOf(element);

    while (parent) {
        if (isQuoteContainer(parent)) return true;
        parent = parentElementOf(parent);
    }

    return false;
};

const wrapLooseQuoteParagraphs = ({ root, styleEngine, baseline, diagnostics }) => {
    const visit = (parent) => {
        let child = firstElementChildOf(parent);

        while (child) {
            if (!isQuoteContainer(child)) visit(child);
            child = nextElementOf(child);
        }

        let current = firstElementChildOf(parent);

        while (current) {
            if (!isQuoteParagraph(current)) {
                current = nextElementOf(current);
                continue;
            }

            const run = [];
            let lastQuoteStyle = null;
            let node = current;

            while (node && isQuoteParagraph(node)) {
                run.push(node);
                lastQuoteStyle = styleEngine.styleOf(node);
                node = nextElementOf(node);
            }

            if (node && isQuoteSource(node)) {
                run.push(node);
                node = nextElementOf(node);
            } else if (
                node &&
                looksLikeAttributionSibling({ element: node, referenceStyle: lastQuoteStyle, styleEngine, baseline })
            ) {
                markSource(node, diagnostics);
                run.push(node);
                node = nextElementOf(node);
            }

            const wrapper = parent.ownerDocument.createElement("div");
            wrapper.setAttribute(ROLE_ATTRIBUTE, "quote");
            parent.insertBefore(wrapper, run[0]);

            for (const runNode of run) {
                if (runNode.getAttribute(ROLE_ATTRIBUTE) === "quote") runNode.removeAttribute(ROLE_ATTRIBUTE);
                wrapper.appendChild(runNode);
            }

            current = node;
        }
    };

    visit(root);
};

export function finalizeSectionStructure({ root, roles, styleEngine, baseline, diagnostics }) {
    applyCandidateRoles({ root, roles, diagnostics });

    const containers = Array.from(root.querySelectorAll(`blockquote, [${ROLE_ATTRIBUTE}="quote"]`)).filter(
        isQuoteContainer,
    );

    for (const container of containers) {
        markContainerAttributions({ container, styleEngine, baseline, diagnostics });
    }

    wrapLooseQuoteParagraphs({ root, styleEngine, baseline, diagnostics });

    for (const source of Array.from(root.querySelectorAll(`[${ROLE_ATTRIBUTE}="quote-source"]`))) {
        if (!isInsideQuoteContainer(source)) source.removeAttribute(ROLE_ATTRIBUTE);
    }
}
