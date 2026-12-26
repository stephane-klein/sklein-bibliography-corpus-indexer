import dedent from "dedent";

import { NonRetryableJobError } from "#lib/server/jobs/errors.js";
import { wrapMarkdown } from "./markdown/html-to-markdown.js";

export const MARKDOWN_CLEAN_PROMPT_VERSION = "markdown-clean-v1";
export const MARKDOWN_CLEAN_SCHEMA_NAME = "markdown_clean";
export const MARKDOWN_CLEAN_OPERATION = "markdown_clean";
export const MAX_CLEAN_CHUNK_CHARS = 6_000;
export const MAX_EDIT_LENGTH_DELTA = 12;
export const MAX_REPORT_EXAMPLES = 20;
export const MIN_CLEAN_OUTPUT_TOKENS = 8_192;
export const MAX_CLEAN_OUTPUT_TOKENS = 65_536;

const INPUT_CHARS_PER_TOKEN = 3;
const OUTPUT_TOKENS_PER_INPUT_TOKEN = 8;
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^\s*#{1,6}\s+/;
const THEMATIC_BREAK = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const BLOCK_MARKER = /^\s*(?:>|(?:[-*+]|\d+[.)])\s+|\||\[\^[^\]]+\]:|\[[^\]]+\]:|<|\\.| {4}|\t)/;
const IMAGE_ONLY = /^\s*!\[[^\]]*\]\([^)]*\)\s*$/;
const HARD_BREAK = /(?: {2,}|\\)$/;
const MARKDOWN_SYNTAX = /[[\]()<>*_`|\\]/g;
const LINK_TARGET = /\]\(([^)]*)\)/g;
const FOOTNOTE_REFERENCE = /\[\^[^\]]+\]/g;
const HTML_TAG = /<[^>]+>/g;
const OCR_DIGIT_CONTEXT = /(\d[\p{L}'’]|[\p{L}]\d|[oOIlZz]{2,}|[Il](?=\d)|\b[Il]\b|\b[gGoOIlZz]{2,}\b)/u;

const SYSTEM_PROMPT = dedent`
    You correct OCR and extraction errors in a book. The text comes from paragraphs of an EPUB or PDF book converted to Markdown.

    Return JSON that follows the provided schema. Return a list of local edits. Each edit is an object with paragraph (the 1-based paragraph number in the request), before (an exact substring of that paragraph, copied verbatim) and after (the corrected text). Return only edits that fix an obvious OCR or extraction error. If a paragraph is fine, return no edit for it. If there is nothing to fix, return an empty edits list.

    Rules:
    - Fix only obvious OCR and extraction errors.
    - Do not translate, modernize, paraphrase, summarize, or add or remove content.
    - Preserve the author's spelling, punctuation style, capitalization and names.
    - Do not change numbers, dates, names or titles unless the OCR is obviously wrong.
    - Preserve Markdown syntax, links, footnote references and emphasis markers exactly.
    - Do not rewrite a whole sentence; keep each edit as local as possible.
    - Do not return an edit that contains a line break.
    - If a passage is ambiguous, leave it unchanged.
`;

const MARKDOWN_CLEAN_RESPONSE_SCHEMA = {
    type: "object",
    properties: {
        edits: {
            type: "array",
            items: {
                type: "object",
                properties: {
                    paragraph: { type: "integer", minimum: 1, title: "Paragraph" },
                    before: { type: "string", title: "Before" },
                    after: { type: "string", title: "After" },
                },
                required: ["paragraph", "before", "after"],
                additionalProperties: false,
                title: "Edit",
            },
            title: "Edits",
        },
    },
    required: ["edits"],
    additionalProperties: false,
    title: "MarkdownClean",
};

const MARKDOWN_CLEAN_RESPONSE_FORMAT = {
    type: "json_schema",
    json_schema: {
        name: MARKDOWN_CLEAN_SCHEMA_NAME,
        strict: true,
        schema: MARKDOWN_CLEAN_RESPONSE_SCHEMA,
    },
};

export function splitMarkdownDocument(raw) {
    const match = raw.match(FRONTMATTER);

    return match ? { prefix: match[0], body: raw.slice(match[0].length) } : { prefix: "", body: raw };
}

function bodyLines(body) {
    const lines = [];
    let start = 0;

    while (start < body.length) {
        const newline = body.indexOf("\n", start);
        const end = newline === -1 ? body.length : newline;
        const rawText = body.slice(start, end);
        const text = rawText.endsWith("\r") ? rawText.slice(0, -1) : rawText;

        lines.push({ start, end, text });

        if (newline === -1) break;

        start = newline + 1;
    }

    return lines;
}

function isCleanableBlock(block) {
    if (block.length === 0) return false;
    if (block.some((line) => HARD_BREAK.test(line.text))) return false;
    if (block.some((line) => BLOCK_MARKER.test(line.text))) return false;

    const raw = block.map((line) => line.text).join("\n");

    return !IMAGE_ONLY.test(raw) && !/^\s*!\[/.test(raw);
}

export function extractCleanableParagraphs(body) {
    const lines = bodyLines(body);
    const paragraphs = [];
    let current = [];
    let fence = null;

    const flush = () => {
        if (current.length === 0) return;

        const block = current;
        current = [];

        if (!isCleanableBlock(block)) return;

        const start = block[0].start;
        const end = block[block.length - 1].end;

        paragraphs.push({
            index: paragraphs.length,
            start,
            end,
            raw: body.slice(start, end),
            text: block.map((line) => line.text.trim()).join(" "),
        });
    };

    for (const line of lines) {
        const trimmed = line.text.trim();
        const fenceMatch = line.text.match(FENCE);

        if (fence !== null) {
            if (fenceMatch && fenceMatch[1][0] === fence) fence = null;
            continue;
        }

        if (fenceMatch) {
            flush();
            fence = fenceMatch[1][0];
            continue;
        }

        if (trimmed === "") {
            flush();
            continue;
        }

        if (HEADING.test(line.text) || THEMATIC_BREAK.test(line.text)) {
            flush();
            continue;
        }

        current.push(line);
    }

    flush();

    return paragraphs;
}

export function chunkParagraphs(paragraphs, maxChars = MAX_CLEAN_CHUNK_CHARS) {
    const chunks = [];
    let current = [];
    let size = 0;

    for (const paragraph of paragraphs) {
        if (current.length > 0 && size + paragraph.text.length > maxChars) {
            chunks.push(current);
            current = [];
            size = 0;
        }

        current.push(paragraph);
        size += paragraph.text.length;
    }

    if (current.length > 0) chunks.push(current);

    return chunks;
}

export function maxTokensForPromptChars(promptChars) {
    const estimatedInputTokens = Math.ceil(promptChars / INPUT_CHARS_PER_TOKEN);

    return Math.min(
        MAX_CLEAN_OUTPUT_TOKENS,
        Math.max(MIN_CLEAN_OUTPUT_TOKENS, estimatedInputTokens * OUTPUT_TOKENS_PER_INPUT_TOKEN),
    );
}

export function buildMarkdownCleanPrompt({ bookTitle = "", author = "", sectionTitle = "", paragraphs }) {
    if (!Array.isArray(paragraphs) || paragraphs.length === 0) {
        throw new Error("paragraphs must be a non-empty array");
    }

    const paragraphBlocks = paragraphs.map((text, index) => `Paragraph ${index + 1}:\n${text}`).join("\n\n");
    const userContent = dedent`
      ${bookTitle ? `Book: ${bookTitle}\n` : ""}${author ? `Author: ${author}\n` : ""}Section title: ${sectionTitle}

      ${paragraphBlocks}
    `;
    const messages = [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userContent },
    ];
    const promptChars = messages.reduce((total, message) => total + message.content.length, 0);

    return {
        maxTokens: maxTokensForPromptChars(promptChars),
        responseFormat: MARKDOWN_CLEAN_RESPONSE_FORMAT,
        messages,
    };
}

export function isTruncatedMarkdownCleanResponse(response) {
    return response?.finish_reason === "length" || typeof response?.text !== "string" || response.text.trim() === "";
}

export function truncatedMarkdownCleanError({ finishReason, outputTokens = 0, maxTokens }) {
    const reason = finishReason === "length" ? "finish_reason=length" : "empty text";

    return new NonRetryableJobError(
        `Markdown clean response is truncated or empty (${reason}, output_tokens=${outputTokens}, max_tokens=${maxTokens})`,
    );
}

export function parseMarkdownCleanJson(text) {
    if (typeof text !== "string" || text.trim() === "") {
        throw new Error("Markdown clean response is empty");
    }

    const cleaned = text
        .trim()
        .replace(/^```[a-z]*\r?\n?/i, "")
        .replace(/\r?\n?```$/, "")
        .trim();

    try {
        return JSON.parse(cleaned);
    } catch (error) {
        throw new Error(`Markdown clean response is not valid JSON: ${error.message}`, { cause: error });
    }
}

export function readCleanEdits(content) {
    const edits = Array.isArray(content) ? content : content?.edits;

    if (!Array.isArray(edits)) {
        throw new Error("Markdown clean response has no edits list");
    }

    return edits;
}

export function parseMarkdownCleanEdits(text) {
    return readCleanEdits(parseMarkdownCleanJson(text));
}

const sentenceCount = (text) => (text.match(/[.!?…](?=\s|$)/g) ?? []).length;

const digitSequences = (text) => (text.match(/\d+/g) ?? []).join("|");

const suspiciousPunctuation = (text) =>
    /\.\s+\p{Ll}/u.test(text) || /[•·]/.test(text) || /\.[,;:]/.test(text) || /\.\s*[,;:]/.test(text);

const markdownStructure = (text) => ({
    syntax: (text.match(MARKDOWN_SYNTAX) ?? []).join(""),
    links: [...text.matchAll(LINK_TARGET)].map((match) => match[1]),
    footnotes: [...text.matchAll(FOOTNOTE_REFERENCE)].map((match) => match[0]),
    html: [...text.matchAll(HTML_TAG)].map((match) => match[0]),
});

export function applyEdits(texts, edits) {
    const output = [...texts];
    const applied = [];
    const rejected = [];

    for (const edit of edits) {
        const index = Number(edit?.paragraph) - 1;
        const before = String(edit?.before ?? "");
        const after = String(edit?.after ?? "");

        const reject = (reason) => rejected.push({ paragraph: index + 1, before, after, reason });

        if (!Number.isInteger(index) || index < 0 || index >= output.length) {
            reject("paragraph out of range");
            continue;
        }

        if (before.length < 3 || after.length === 0 || before === after) {
            reject("empty or too short edit");
            continue;
        }

        if (after.includes("\n") || after.includes("\r")) {
            reject("multiline replacement");
            continue;
        }

        if (Math.abs(after.length - before.length) > MAX_EDIT_LENGTH_DELTA) {
            reject("replacement too long");
            continue;
        }

        const text = output[index];

        if (text.split(before).length - 1 !== 1) {
            reject("before does not occur exactly once");
            continue;
        }

        const next = text.replace(before, after);

        if (digitSequences(text) !== digitSequences(next) && !OCR_DIGIT_CONTEXT.test(before)) {
            reject("digits changed");
            continue;
        }

        if (sentenceCount(text) !== sentenceCount(next)) {
            const shortEdit = before.length <= 100 && Math.abs(after.length - before.length) <= MAX_EDIT_LENGTH_DELTA;

            if (!shortEdit || !suspiciousPunctuation(before)) {
                reject("sentence count changed");
                continue;
            }
        }

        if (JSON.stringify(markdownStructure(text)) !== JSON.stringify(markdownStructure(next))) {
            reject("markdown syntax changed");
            continue;
        }

        output[index] = next;
        applied.push({ paragraph: index + 1, before, after });
    }

    return { texts: output, applied, rejected };
}

export function renderCleanedDocument({ prefix, body, paragraphs, correctedTexts, maxLineLength }) {
    let output = body;

    for (let index = paragraphs.length - 1; index >= 0; index--) {
        const paragraph = paragraphs[index];
        const corrected = correctedTexts[paragraph.index] ?? paragraph.text;

        if (corrected === paragraph.text) continue;

        const replacement = wrapMarkdown(corrected, maxLineLength);

        output = output.slice(0, paragraph.start) + replacement + output.slice(paragraph.end);
    }

    return `${prefix}${output}`;
}

export function appendReportExamples(target, entries) {
    for (const entry of entries) {
        if (target.length >= MAX_REPORT_EXAMPLES) break;
        target.push(entry);
    }
}
