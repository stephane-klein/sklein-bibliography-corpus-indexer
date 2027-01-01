import MarkdownIt from "markdown-it";
import footnote from "markdown-it-footnote";
import { formatTimecode, leadingTimecode, youtubeUrlAt } from "#lib/shared/video-timecode.js";

// The corpus comes from EPUB files: an index entry links to a page of the
// original edition, not to a page of this application. Such a link has no
// target here, so the page number stays visible and the link is defused.
const epubPageHref = /^[^:/?#]+\.x?html?(?:[#?]|$)/i;

const DEFAULT_PARAGRAPH_ANCHOR_LABEL = "Copy the link to this paragraph";
const DEFAULT_HEADING_ANCHOR_LABEL = "Copy the link to this section";
const DEFAULT_TIMECODE_LABEL = (time) => `Open the video at ${time}`;

// "|déduit" tells that a model wrote the title. The author did not.
const CALLOUT_MARKER = /^\[!([A-Za-zÀ-ÿ]+)(\|déduit)?\](?:[ \t]+([^\n]*))?[ \t]*(?:\n|$)/u;
const CALLOUT_TYPES = new Map([
    ["note", { type: "note", title: "Note" }],
    ["tip", { type: "tip", title: "Tip" }],
    ["important", { type: "important", title: "Important" }],
    ["warning", { type: "warning", title: "Warning" }],
    ["caution", { type: "caution", title: "Caution" }],
    ["encadre", { type: "encadre", title: "Encadré" }],
]);

const normalizeCalloutType = (value) =>
    value
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase();

const SLIDE_IMAGE_OPTIONS = new Set(["frame", "stretch", "cover", "contain"]);
const SLIDE_IMAGE_OPTION_BLOCK = /^\{([^{}]*)\}(?=\s|$)/u;
const SLIDE_CENTER_DIRECTIVE = "{center}";

const md = new MarkdownIt({
    // Content is imported from local files, but raw HTML is never part of it.
    html: false,
    linkify: false,
    // The corpus already holds typographic apostrophes and uses straight
    // quotes for inches: typographer would turn 6" into 6”.
    typographer: false,
}).use(footnote);

// The table is wrapped in a scrollable div. The wrapper carries the anchor
// attributes, because the table token is the block that holds a chunk.
md.renderer.rules.table_open = (tokens, idx, _options, _env, self) => {
    return `<div class="table-wrap"${self.renderAttrs(tokens[idx])}><table>\n`;
};

md.renderer.rules.table_close = () => "</table></div>\n";

// The ref is already wrapped in <sup>, so the caption is a bare number.
md.renderer.rules.footnote_caption = (tokens, idx) => String(tokens[idx].meta.id + 1);

md.renderer.rules.callout_open = (tokens, idx, _options, _env, self) => {
    const token = tokens[idx];
    const callout = token.meta?.callout ?? { type: "note", title: "Note" };
    const attrs = self.renderAttrs(token);

    return (
        `<aside class="callout callout-${callout.type}" data-callout="${callout.type}"${attrs}>\n` +
        `<p class="callout-title"${callout.isDeduced ? " data-deduced-title" : ""}>${md.utils.escapeHtml(callout.title)}</p>\n`
    );
};

md.renderer.rules.callout_close = () => "</aside>\n";

const renderLinkOpen =
    md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const href = tokens[idx].attrGet("href");

    if (href && epubPageHref.test(href)) {
        tokens[idx].attrs = tokens[idx].attrs.filter(([name]) => name !== "href");
        tokens[idx].attrSet("class", "page-ref");
    }

    return renderLinkOpen(tokens, idx, options, env, self);
};

export function renderMarkdown(source, options = {}) {
    if (!source) {
        return "";
    }

    const { tokens, env } = prepareTokens(source, options);

    return md.renderer.render(tokens, md.options, env);
}

// A slide starts at the top of the frame. A slide that holds only a heading,
// or that opens with a `{center}` line, keeps its content vertically centered.
export function renderSlide(source, options = {}) {
    if (!source) {
        return { html: "", centered: false };
    }

    const { tokens, env } = prepareTokens(source, options);
    const centered = takeSlideCenterOption(tokens) || isHeadingOnlySlide(tokens);

    return {
        html: md.renderer.render(tokens, md.options, env),
        centered,
    };
}

function prepareTokens(source, options) {
    const {
        chunks = [],
        labels = {},
        anchors = true,
        videoUrl = null,
        resolveImage = null,
        slideImages = false,
    } = options;
    const env = {};
    const normalized = source.replaceAll("\r\n", "\n");
    const tokens = md.parse(normalized, env);

    transformCallouts(tokens, env);
    annotateQuoteBlocks(tokens);

    if (resolveImage) {
        rewriteImageSources(tokens, resolveImage);
    }

    if (slideImages) {
        annotateSlideImages(tokens);
    }

    if (chunks.length > 0) {
        annotateChunkBlocks(tokens, normalized, chunks);
        annotateTimecodes(tokens, {
            videoUrl,
            label: labels.timecode ?? DEFAULT_TIMECODE_LABEL,
        });
    }

    if (anchors) {
        annotateHeadingBlocks(tokens);
        appendAnchorLinks(tokens, labels);
    }

    return { tokens, env };
}

function findBlockquoteClose(tokens, start) {
    let depth = 0;

    for (let index = start; index < tokens.length; index += 1) {
        if (tokens[index].type === "blockquote_open") depth += 1;
        if (tokens[index].type === "blockquote_close") {
            depth -= 1;
            if (depth === 0) return index;
        }
    }

    return -1;
}

// A callout uses the blockquote alert syntax:
//
// > [!ENCADRÉ]
// > body
//
// A title can follow the marker. "[!ENCADRÉ|déduit] Title" marks a title that a model wrote.
// The marker paragraph becomes the callout title and the remaining block stays
// ordinary Markdown content.
function transformCallouts(tokens, env) {
    for (let index = 0; index < tokens.length; index += 1) {
        if (tokens[index].type !== "blockquote_open") continue;

        const paragraphOpen = tokens[index + 1];
        const inline = tokens[index + 2];
        const paragraphClose = tokens[index + 3];

        if (
            paragraphOpen?.type !== "paragraph_open" ||
            inline?.type !== "inline" ||
            paragraphClose?.type !== "paragraph_close"
        ) {
            continue;
        }

        const match = CALLOUT_MARKER.exec(inline.content);
        if (!match) continue;

        const callout = CALLOUT_TYPES.get(normalizeCalloutType(match[1]));
        if (!callout) continue;

        const closeIndex = findBlockquoteClose(tokens, index);
        if (closeIndex < 0) continue;

        const ownTitle = match[3]?.trim();
        const title = ownTitle || callout.title;
        const isDeduced = Boolean(match[2] && ownTitle);
        const rest = inline.content.slice(match[0].length).replace(/^\n/, "");

        tokens[index].type = "callout_open";
        tokens[index].tag = "aside";
        tokens[index].meta = { ...(tokens[index].meta ?? {}), callout: { ...callout, title, isDeduced } };
        tokens[closeIndex].type = "callout_close";
        tokens[closeIndex].tag = "aside";

        if (rest.trim() === "") {
            tokens.splice(index + 1, 3);
        } else {
            inline.content = rest;
            inline.children = md.parseInline(rest, env)[0]?.children ?? [];
        }
    }
}

const QUOTE_ATTRIBUTION = /^—\s+/u;

function isEmphasisOnlyInline(token) {
    const children = token.children ?? [];
    if (children.length < 3) return false;

    const first = children[0];
    const last = children[children.length - 1];

    return (
        (first.type === "em_open" && last.type === "em_close") ||
        (first.type === "strong_open" && last.type === "strong_close")
    );
}

// The converter writes standard blockquotes and ends an attributed quote with
// a paragraph that starts with an em dash. The renderer only adds classes for
// the shared style; the Markdown source stays CommonMark.
function annotateQuoteBlocks(tokens) {
    let blockquoteDepth = 0;
    let seenBody = false;
    let currentQuote = null;
    let currentParagraph = null;

    tokens.forEach((token, index) => {
        if (token.type === "blockquote_open") {
            blockquoteDepth += 1;

            if (blockquoteDepth === 1) {
                token.attrJoin("class", seenBody ? "quote" : "quote exergue");
                currentQuote = { lastParagraph: null };
            }

            return;
        }

        if (token.type === "blockquote_close") {
            if (blockquoteDepth === 1 && currentQuote) {
                if (QUOTE_ATTRIBUTION.test(currentQuote.lastParagraph?.inline?.content ?? "")) {
                    currentQuote.lastParagraph.open.attrJoin("class", "quote-source");
                }
                currentQuote = null;
            }

            blockquoteDepth = Math.max(0, blockquoteDepth - 1);
            return;
        }

        if (blockquoteDepth === 1) {
            if (token.type === "paragraph_open") {
                currentParagraph = { open: token, inline: null };
            } else if (token.type === "inline" && currentParagraph) {
                currentParagraph.inline = token;
            } else if (token.type === "paragraph_close" && currentParagraph) {
                currentQuote.lastParagraph = currentParagraph;
                currentParagraph = null;
            }

            return;
        }

        if (blockquoteDepth > 0) return;

        if (token.type === "paragraph_open") {
            const inline = tokens[index + 1];
            if (inline?.type === "inline" && !isEmphasisOnlyInline(inline)) {
                seenBody = true;
            }
        } else if (
            token.type === "fence" ||
            token.type === "code_block" ||
            token.type === "hr" ||
            token.type === "callout_open" ||
            token.type === "table_open" ||
            token.type === "bullet_list_open" ||
            token.type === "ordered_list_open"
        ) {
            seenBody = true;
        }
    });
}

function takeSlideCenterOption(tokens) {
    const open = tokens[0];
    const inline = tokens[1];
    const close = tokens[2];

    if (
        open?.type !== "paragraph_open" ||
        inline?.type !== "inline" ||
        close?.type !== "paragraph_close" ||
        inline.content.trim() !== SLIDE_CENTER_DIRECTIVE
    ) {
        return false;
    }

    tokens.splice(0, 3);

    return true;
}

function isHeadingOnlySlide(tokens) {
    return (
        tokens.length === 3 &&
        tokens[0]?.type === "heading_open" &&
        tokens[1]?.type === "inline" &&
        tokens[2]?.type === "heading_close"
    );
}

// The page renderer turns relative image paths into application media URLs.
// External links and data URLs keep the source Markdown value.
function rewriteImageSources(tokens, resolveImage) {
    for (const token of tokens) {
        if (token.type !== "inline" || !Array.isArray(token.children)) {
            continue;
        }

        for (const child of token.children) {
            if (child.type !== "image") {
                continue;
            }

            const source = child.attrGet("src");
            const resolved = resolveImage(source);

            if (resolved) {
                child.attrSet("src", resolved);
            }
        }
    }
}

// Slide images can carry options after the closing parenthesis, for example
// `![Photo](photo.jpg){frame}`. Only known option names are consumed. Unknown
// text stays visible in the slide. A paragraph that holds only images is marked
// so the slideshow layout can center it and give it the remaining space.
function annotateSlideImages(tokens) {
    tokens.forEach((token, index) => {
        if (token.type !== "paragraph_open") {
            return;
        }

        const inline = tokens[index + 1];

        if (inline?.type !== "inline" || !Array.isArray(inline.children)) {
            return;
        }

        applySlideImageOptions(inline.children);

        const images = inline.children.filter((child) => child.type === "image");

        if (images.length === 0 || !inline.children.every(isSlideImageWhitespace)) {
            return;
        }

        token.attrJoin("class", "slide-media");

        if (images.length === 1) {
            const background = slideImageBackground(images[0]);

            if (background) {
                token.attrJoin("class", `slide-media-${background}`);
            }
        }
    });
}

function applySlideImageOptions(children) {
    for (let index = 0; index < children.length; index += 1) {
        const image = children[index];

        if (image.type !== "image") {
            continue;
        }

        const next = children[index + 1];

        if (next?.type !== "text") {
            continue;
        }

        const match = SLIDE_IMAGE_OPTION_BLOCK.exec(next.content);

        if (!match) {
            continue;
        }

        const names = match[1].trim().split(/\s+/u).filter(Boolean);

        if (names.length === 0 || names.some((name) => !SLIDE_IMAGE_OPTIONS.has(name))) {
            continue;
        }

        const options = new Set(names);

        applyImageOptionClasses(image, options);

        const rest = next.content.slice(match[0].length);

        if (rest.length === 0) {
            children.splice(index + 1, 1);
        } else {
            next.content = rest;
        }
    }
}

function applyImageOptionClasses(image, options) {
    if (options.has("frame")) {
        image.attrJoin("class", "slide-image-frame");
    }

    if (options.has("stretch")) {
        image.attrJoin("class", "slide-image-stretch");
    }

    image.meta = { ...(image.meta ?? {}), slideImageOptions: options };
}

function slideImageBackground(image) {
    const options = image.meta?.slideImageOptions;

    if (!options) {
        return null;
    }

    if (options.has("cover")) {
        return "cover";
    }

    if (options.has("contain")) {
        return "contain";
    }

    return null;
}

function isSlideImageWhitespace(child) {
    if (child.type === "image") {
        return true;
    }

    if (child.type === "softbreak" || child.type === "hardbreak") {
        return true;
    }

    return child.type === "text" && child.content.trim() === "";
}

// One entry per rendered block: the first chunk index of the block and the
// range of chunks whose text starts inside it. A long paragraph split into
// several chunks keeps one id and one range, so a link to any of its chunks
// still lands on the paragraph.
function annotateChunkBlocks(tokens, source, chunks) {
    const lineStarts = buildLineStarts(source);
    const blocks = tokens.filter(isBlockToken);
    const entries = new Map();
    let cursor = 0;

    for (const chunk of chunks) {
        if (!Number.isInteger(chunk?.chunk_index) || typeof chunk.content !== "string" || chunk.content.length === 0) {
            continue;
        }

        // Chunks arrive in document order. Searching from the previous match
        // keeps duplicate paragraphs in the right order. The fallback covers a
        // chunk that overlaps the previous one by its last sentence.
        let position = source.indexOf(chunk.content, cursor);

        if (position === -1) {
            position = source.indexOf(chunk.content);
        }

        if (position === -1) {
            continue;
        }

        cursor = position + 1;

        const startLine = lineAt(lineStarts, position);
        const endLine = lineAt(lineStarts, position + chunk.content.length - 1);
        const token = findBlockToken(blocks, startLine, endLine);

        if (!token) {
            continue;
        }

        const marker = leadingTimecode(chunk.content);
        const startSeconds = Number.isInteger(chunk.start_seconds) ? chunk.start_seconds : (marker?.seconds ?? null);
        const entry = entries.get(token);

        if (entry) {
            entry.first = Math.min(entry.first, chunk.chunk_index);
            entry.last = Math.max(entry.last, chunk.chunk_index);

            if (entry.startSeconds === null && startSeconds !== null) {
                entry.startSeconds = startSeconds;
            }
        } else {
            entries.set(token, { first: chunk.chunk_index, last: chunk.chunk_index, startSeconds });
        }
    }

    for (const [token, entry] of entries) {
        token.attrSet("id", `chunk-${entry.first}`);
        token.attrSet("data-chunk-start", String(entry.first));
        token.attrSet("data-chunk-end", String(entry.last));

        if (entry.startSeconds !== null) {
            token.attrSet("data-timecode", String(entry.startSeconds));
        }
    }
}

// A video transcript renders a clickable timecode at the start of each block.
// The upgrade path keeps the old chunk text, which has no inline marker: the
// badge is then prepended from start_seconds. The normal import path keeps the
// marker in the text: the badge replaces it.
function annotateTimecodes(tokens, { videoUrl, label }) {
    const labelOf = typeof label === "function" ? label : DEFAULT_TIMECODE_LABEL;

    tokens.forEach((token, index) => {
        if (token.type !== "paragraph_open" && token.type !== "heading_open") {
            return;
        }

        const seconds = Number.parseInt(token.attrGet("data-timecode"), 10);

        if (!Number.isInteger(seconds)) {
            return;
        }

        const inline = tokens[index + 1];

        if (inline?.type !== "inline" || !Array.isArray(inline.children)) {
            return;
        }

        const first = inline.children[0];
        const marker = first?.type === "text" ? leadingTimecode(first.content) : null;
        const badgeLabel = marker?.label ?? formatTimecode(seconds);

        if (!badgeLabel) {
            return;
        }

        const badge = timecodeToken({
            seconds,
            badgeLabel,
            videoUrl,
            title: labelOf(badgeLabel),
        });
        const rest = marker ? first.content.slice(marker.length) : null;

        if (marker) {
            const replacement = [badge];

            if (rest) {
                replacement.push({ ...first, content: rest });
            }

            inline.children.splice(0, 1, ...replacement);
            return;
        }

        inline.children.unshift(badge);
    });
}

function timecodeToken({ seconds, badgeLabel, videoUrl, title }) {
    const href = youtubeUrlAt(videoUrl, seconds);
    const label = escapeAttribute(title);
    const content = href
        ? `<a class="timecode" href="${escapeAttribute(href)}" target="_blank" rel="noopener noreferrer" ` +
          `title="${label}" aria-label="${label}">${badgeLabel}</a> `
        : `<span class="timecode">${badgeLabel}</span> `;

    return {
        type: "html_inline",
        content,
        tag: "",
        attrs: null,
        map: null,
        nesting: 0,
        level: 0,
        children: null,
        markup: "",
        info: "",
        meta: null,
        block: false,
        hidden: false,
    };
}

// The chunker skips headings, so a heading has no chunk of its own. It gets a
// readable section anchor instead, like the section links of a documentation
// site. A heading that already holds a chunk (a setext heading is a text block
// for the chunker) keeps its chunk anchor.
function annotateHeadingBlocks(tokens) {
    const usedSlugs = new Set();

    tokens.forEach((token, index) => {
        if (token.type !== "heading_open" || token.attrGet("id")) {
            return;
        }

        const inline = tokens[index + 1];
        const text = inline?.type === "inline" ? inlineText(inline) : "";
        const slug = uniqueSlug(slugify(text) || `heading-${index}`, usedSlugs);

        token.attrSet("id", `section-${slug}`);
    });
}

function calloutFirstInline(tokens, openIndex) {
    for (let index = openIndex + 1; index < tokens.length; index += 1) {
        if (tokens[index].type === "callout_close") return null;
        if (tokens[index].type !== "paragraph_open") continue;

        const inline = tokens[index + 1];
        if (inline?.type === "inline" && Array.isArray(inline.children)) return inline;
    }

    return null;
}

function appendAnchorLinks(tokens, labels) {
    tokens.forEach((token, index) => {
        if (token.type === "callout_open") {
            const id = token.attrGet("id");
            const inline = id ? calloutFirstInline(tokens, index) : null;
            if (!id || !inline) return;

            inline.children.push(anchorLinkToken(id, labels.paragraph ?? DEFAULT_PARAGRAPH_ANCHOR_LABEL));
            return;
        }

        if (token.type !== "paragraph_open" && token.type !== "heading_open") {
            return;
        }

        const id = token.attrGet("id");

        if (!id) {
            return;
        }

        const inline = tokens[index + 1];

        if (inline?.type !== "inline" || !Array.isArray(inline.children)) {
            return;
        }

        const label =
            token.type === "heading_open"
                ? (labels.heading ?? DEFAULT_HEADING_ANCHOR_LABEL)
                : (labels.paragraph ?? DEFAULT_PARAGRAPH_ANCHOR_LABEL);

        inline.children.push(anchorLinkToken(id, label));
    });
}

function anchorLinkToken(id, label) {
    const escaped = escapeAttribute(label);

    return {
        type: "html_inline",
        content:
            `<a class="anchor-link" href="#${id}" title="${escaped}" aria-label="${escaped}">` +
            `<span aria-hidden="true">#</span></a>`,
        tag: "",
        attrs: null,
        map: null,
        nesting: 0,
        level: 0,
        children: null,
        markup: "",
        info: "",
        meta: null,
        block: false,
        hidden: false,
    };
}

// Only visible block tokens can carry an id. The inline token has no tag of
// its own, and a footnote block sits away from its source lines.
function isBlockToken(token) {
    return (
        Array.isArray(token.map) &&
        !token.hidden &&
        token.nesting !== -1 &&
        token.type !== "inline" &&
        !token.type.startsWith("footnote_")
    );
}

// Prefer the deepest block that covers the whole chunk. A chunk that spans two
// top-level blocks (a paragraph immediately followed by a list, for example)
// has no common block: the start block is the best visible target.
function findBlockToken(blocks, startLine, endLine) {
    let startToken = null;
    let spanToken = null;

    for (const token of blocks) {
        const [start, end] = token.map;

        if (start > startLine || startLine >= end) {
            continue;
        }

        if (!startToken || token.level > startToken.level) {
            startToken = token;
        }

        if (endLine < end && (!spanToken || token.level > spanToken.level)) {
            spanToken = token;
        }
    }

    return spanToken ?? startToken;
}

function buildLineStarts(source) {
    const starts = [0];

    for (let index = 0; index < source.length; index += 1) {
        if (source[index] === "\n") {
            starts.push(index + 1);
        }
    }

    return starts;
}

function lineAt(lineStarts, position) {
    let low = 0;
    let high = lineStarts.length - 1;

    while (low < high) {
        const middle = (low + high + 1) >> 1;

        if (lineStarts[middle] <= position) {
            low = middle;
        } else {
            high = middle - 1;
        }
    }

    return low;
}

function inlineText(token) {
    const text = (token.children ?? [])
        .map((child) => {
            if (child.type === "text" || child.type === "code_inline") {
                return child.content;
            }

            if (child.type === "softbreak" || child.type === "hardbreak") {
                return " ";
            }

            if (child.type === "image") {
                return child.content;
            }

            return "";
        })
        .join("");

    return text || token.content || "";
}

function slugify(text) {
    return text
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}

function uniqueSlug(slug, usedSlugs) {
    let candidate = slug;
    let count = 1;

    while (usedSlugs.has(candidate)) {
        count += 1;
        candidate = `${slug}-${count}`;
    }

    usedSlugs.add(candidate);

    return candidate;
}

function escapeAttribute(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll('"', "&quot;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
}
