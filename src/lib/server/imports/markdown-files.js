import * as yaml from "js-yaml";

import { formatAuthorName } from "./author-name.js";

export function parseMarkdown(text) {
    const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);

    if (!match) {
        return { frontmatter: {}, body: text };
    }

    const parsed = yaml.load(match[1]);
    const frontmatter = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};

    return { frontmatter, body: text.slice(match[0].length) };
}

export function markdownTitleOf(frontmatter, body, fallback) {
    if (typeof frontmatter.title === "string" && frontmatter.title.trim()) {
        return frontmatter.title.trim();
    }

    const heading = body.match(/^#\s+(.+?)\s*$/m);

    return heading ? heading[1].trim() : fallback;
}

export function normalizeAuthors(value) {
    if (Array.isArray(value)) {
        return value.filter((author) => typeof author === "string" && author.trim()).map(formatAuthorName);
    }

    return typeof value === "string" && value.trim() ? [formatAuthorName(value)] : [];
}

export function normalizeOriginalPublishedDate(value) {
    if (value instanceof Date) {
        return value.toISOString().slice(0, 10);
    }

    if (typeof value === "string" && value.trim()) {
        return value.trim();
    }

    if (Number.isInteger(value)) {
        return String(value);
    }

    return null;
}
