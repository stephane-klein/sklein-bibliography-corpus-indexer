import TurndownService from "turndown";

import { HEADING_ROLE_ATTRIBUTE, ROLE_ATTRIBUTE, VERSE_LINE_ATTRIBUTE } from "./structure.js";

const DEFAULT_MAX_LINE_LENGTH = 120;

const LIST_MARKER = /^(\s*(?:[-*+]|\d+[.)])\s+)/;
const QUOTE_MARKER = /^(\s*(?:>\s?)+)/;
const FENCE = /^\s*(`{3,}|~{3,})/;

const CALLOUT_MARKERS = new Map([
    ["note", "NOTE"],
    ["tip", "TIP"],
    ["important", "IMPORTANT"],
    ["warning", "WARNING"],
    ["caution", "CAUTION"],
    ["encadre", "ENCADRÉ"],
]);

const calloutMarkerOf = (type) => {
    const normalized = String(type)
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase();

    return CALLOUT_MARKERS.get(normalized) ?? String(type).toUpperCase();
};

const BASE_HEADING_LEVELS = new Map([["pre-title", 2]]);

const semanticHeadingRole = (node) => {
    if (node.nodeName !== "P") return null;

    return node.getAttribute?.(HEADING_ROLE_ATTRIBUTE) ?? null;
};

const semanticHeadingLevel = (role, seenPreTitle) => {
    const levelMatch = role.match(/^level-(\d+)$/);
    const base = levelMatch ? 2 + (Number(levelMatch[1]) - 1) : (BASE_HEADING_LEVELS.get(role) ?? 2);
    const offset = seenPreTitle && role !== "pre-title" ? 1 : 0;

    return Math.min(6, base + offset);
};

const headingTextOf = (content) => content.replace(/[ \t]*\n+[ \t]*/g, " ").trim();

const blockquoteOf = (content) =>
    content
        .trim()
        .split("\n")
        .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
        .join("\n");

const escapeCell = (value) =>
    value
        .replace(/\s*\n+\s*/g, " ")
        .trim()
        .replace(/\|/g, "\\|");

const wrapLine = (line, width) => {
    const hardBreak = /(?:\s{2,}|\\)$/.test(line) ? "  " : "";
    const body = hardBreak ? line.replace(/(?:\s{2,}|\\)$/, "") : line;

    let firstPrefix = "";
    let restPrefix = "";
    const list = body.match(LIST_MARKER);
    if (list) {
        firstPrefix = list[1];
        restPrefix = " ".repeat(firstPrefix.length);
    } else {
        const quote = body.match(QUOTE_MARKER);
        if (quote) {
            firstPrefix = quote[1];
            restPrefix = quote[1];
        }
    }

    const words = body.slice(firstPrefix.length).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [line];

    const lines = [];
    let current = firstPrefix;
    for (const word of words) {
        if (current === firstPrefix || current === restPrefix) {
            current += word;
        } else if (current.length + word.length + 1 <= width) {
            current += ` ${word}`;
        } else {
            lines.push(current);
            current = restPrefix + word;
        }
    }
    lines.push(current);
    lines[lines.length - 1] += hardBreak;
    return lines;
};

export const wrapMarkdown = (markdown, width) => {
    if (!Number.isInteger(width) || width <= 0) return markdown;

    const output = [];
    let fence = null;
    for (const line of markdown.split("\n")) {
        const match = line.match(FENCE);
        if (fence) {
            output.push(line);
            if (match && match[1][0] === fence) fence = null;
            continue;
        }
        if (match) {
            fence = match[1][0];
            output.push(line);
            continue;
        }
        if (line.length <= width || /^\s*\|/.test(line) || /^\s*#{1,6}\s/.test(line)) {
            output.push(line);
            continue;
        }
        output.push(...wrapLine(line, width));
    }
    return output.join("\n");
};

const createService = ({ headingLevel, imageResolver, footnotes, removeElements }) => {
    const service = new TurndownService({
        headingStyle: "atx",
        codeBlockStyle: "fenced",
        bulletListMarker: "-",
    });
    service.remove(["script", "style"]);

    if (removeElements) {
        service.addRule("tocFootnoteDefinition", {
            filter: (node) => node.nodeType === 1 && removeElements(node),
            replacement: () => "",
        });
    }

    service.addRule("callout", {
        filter: (node) =>
            (node.nodeName === "ASIDE" || node.nodeName === "DIV") && Boolean(node.getAttribute?.("data-callout")),
        replacement: (_content, node) => {
            const type = node.getAttribute("data-callout") ?? "note";
            const title = (node.getAttribute("data-callout-title") ?? "").trim();
            const inner = service.turndown(node.innerHTML).trim();
            const header = `[!${calloutMarkerOf(type)}]${title ? ` ${title}` : ""}`;
            const body = inner ? `${header}\n\n${inner}` : header;

            return `\n\n${blockquoteOf(body)}\n\n`;
        },
    });

    if (headingLevel) {
        service.addRule("tocHeading", {
            filter: ["h1", "h2", "h3", "h4", "h5", "h6"],
            replacement: (content, node) => {
                const text = headingTextOf(content);
                if (!text) return "";
                const level = headingLevel(node);
                if (level === null || level === undefined) return `\n\n${text}\n\n`;
                return `\n\n${"#".repeat(level)} ${text}\n\n`;
            },
        });
    }

    const semanticHeadingState = { seenPreTitle: false };

    service.addRule("semanticHeading", {
        filter: (node) => semanticHeadingRole(node) !== null,
        replacement: (content, node) => {
            const text = headingTextOf(content);
            const role = semanticHeadingRole(node);
            if (!text || role === null) return "";
            if (role === "pre-title") semanticHeadingState.seenPreTitle = true;
            const level = semanticHeadingLevel(role, semanticHeadingState.seenPreTitle);
            return `\n\n${"#".repeat(level)} ${text}\n\n`;
        },
    });

    service.addRule("semanticQuote", {
        filter: (node) => node.nodeName !== "P" && node.getAttribute?.(ROLE_ATTRIBUTE) === "quote",
        replacement: (_content, node) => {
            const content = service.turndown(node.innerHTML);
            if (!content.trim()) return "";
            return `\n\n${blockquoteOf(content)}\n\n`;
        },
    });

    service.addRule("semanticQuoteSource", {
        filter: (node) => node.nodeName === "P" && node.getAttribute?.(ROLE_ATTRIBUTE) === "quote-source",
        replacement: (content) => {
            const text = content.trim().replace(/^[—–]\s*/, "");
            return text ? `\n\n— ${text}\n\n` : "";
        },
    });

    service.addRule("semanticVerse", {
        filter: (node) => node.getAttribute?.(ROLE_ATTRIBUTE) === "verse",
        replacement: (_content, node) => {
            const paragraphs = Array.from(node.querySelectorAll("p"));
            const lineParagraphs = paragraphs.filter(
                (paragraph) => paragraph.getAttribute?.(VERSE_LINE_ATTRIBUTE) === "true",
            );
            const lines = (lineParagraphs.length > 0 ? lineParagraphs : paragraphs)
                .map((paragraph) => service.turndown(paragraph.innerHTML).trim())
                .filter((line) => line.length > 0);
            const text = lines.length > 0 ? lines.join("  \n") : service.turndown(node.innerHTML).trim();
            return text ? `\n\n${text}\n\n` : "";
        },
    });

    if (footnotes) {
        service.addRule("tocFootnote", {
            filter: (node) => node.nodeName === "A" && footnotes.has(node),
            replacement: (_content, node) => `[^${footnotes.resolve(node)}]`,
        });
    }

    if (imageResolver) {
        service.addRule("tocImage", {
            filter: "img",
            replacement: (_content, node) => {
                const src = node.getAttribute("src");
                if (!src) return "";
                const resolved = imageResolver(src);
                if (!resolved) return "";
                const alt = (node.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim();
                const title = (node.getAttribute("title") ?? "").replace(/\s+/g, " ").replace(/"/g, '\\"');
                return `![${alt}](${resolved}${title ? ` "${title}"` : ""})`;
            },
        });
    }

    service.addRule("tocTable", {
        filter: (node) => node.nodeName === "TABLE",
        replacement: (_content, node) => {
            const rows = Array.from(node.querySelectorAll("tr"));
            if (rows.length === 0) return "";
            const grid = rows.map((row) =>
                Array.from(row.childNodes)
                    .filter((cell) => cell.nodeName === "TD" || cell.nodeName === "TH")
                    .map((cell) => escapeCell(service.turndown(cell.innerHTML))),
            );
            const width = Math.max(...grid.map((row) => row.length));
            const padded = grid.map((row) => [...row, ...Array(width - row.length).fill("")]);
            const [header, ...body] = padded;
            const lines = [
                `| ${header.join(" | ")} |`,
                `| ${header.map(() => "---").join(" | ")} |`,
                ...body.map((row) => `| ${row.join(" | ")} |`),
            ];
            return `\n\n${lines.join("\n")}\n\n`;
        },
    });

    return service;
};

export const htmlToMarkdown = (html, options = {}) => {
    const width = options.maxLineLength ?? DEFAULT_MAX_LINE_LENGTH;
    return wrapMarkdown(createService(options).turndown(html).trim(), width);
};
