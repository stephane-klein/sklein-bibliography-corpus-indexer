import TurndownService from "turndown";

import { HEADING_ROLE_ATTRIBUTE, ROLE_ATTRIBUTE, VERSE_LINE_ATTRIBUTE } from "./structure.js";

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
    if (node.nodeName !== "P" && node.nodeName !== "DIV") return null;

    return node.getAttribute?.(HEADING_ROLE_ATTRIBUTE) ?? null;
};

// The role "under-1" is one level below the last heading of the book itself, because the
// model does not know the level of the chapter it reads.
const semanticHeadingLevel = (role, { seenPreTitle, parentLevel }) => {
    const underMatch = role.match(/^under-(\d+)$/);
    const levelMatch = role.match(/^level-(\d+)$/);
    const ownLevel = levelMatch ? 2 + (Number(levelMatch[1]) - 1) : (BASE_HEADING_LEVELS.get(role) ?? 2);
    const base = underMatch ? parentLevel + Number(underMatch[1]) : ownLevel;
    const offset = seenPreTitle && !underMatch && role !== "pre-title" ? 1 : 0;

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
        .replace(/\|/g, "\\|")
        .replace(/^\\-/, "-");

const createService = ({ headingLevel, imageResolver, footnotes, removeElements }) => {
    const service = new TurndownService({
        headingStyle: "atx",
        codeBlockStyle: "fenced",
        bulletListMarker: "-",
        emDelimiter: "*",
        hr: "---",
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
            const deduced = title && node.getAttribute("data-callout-deduced") ? "|déduit" : "";
            const header = `[!${calloutMarkerOf(type)}${deduced}]${title ? ` ${title}` : ""}`;
            const body = inner ? `${header}\n\n${inner}` : header;

            return `\n\n${blockquoteOf(body)}\n\n`;
        },
    });

    const semanticHeadingState = { seenPreTitle: false, parentLevel: 1 };

    if (headingLevel) {
        service.addRule("tocHeading", {
            filter: ["h1", "h2", "h3", "h4", "h5", "h6"],
            replacement: (content, node) => {
                const text = headingTextOf(content);
                if (!text) return "";
                const level = headingLevel(node);
                if (level === null || level === undefined) return `\n\n${text}\n\n`;
                semanticHeadingState.parentLevel = level;
                return `\n\n${"#".repeat(level)} ${text}\n\n`;
            },
        });
    }

    service.addRule("semanticHeading", {
        filter: (node) => semanticHeadingRole(node) !== null,
        replacement: (content, node) => {
            const text = headingTextOf(content);
            const role = semanticHeadingRole(node);
            if (!text || role === null) return "";
            if (role === "pre-title") semanticHeadingState.seenPreTitle = true;
            const level = semanticHeadingLevel(role, semanticHeadingState);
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

export const htmlToMarkdown = (html, options = {}) => createService(options).turndown(html).trim();
