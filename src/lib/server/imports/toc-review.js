import dedent from "dedent";

import { NonRetryableJobError } from "#lib/server/jobs/errors.js";

export const TOC_REVIEW_PROMPT_VERSION = "toc-review-v1";
export const TOC_REVIEW_SCHEMA_NAME = "toc_review";
export const TOC_REVIEW_OPERATION = "toc_review";

const MAX_OUTPUT_TOKENS = 65_536;
const MIN_OUTPUT_TOKENS = 16_384;
const OUTPUT_TOKENS_PER_ENTRY = 300;

const SYSTEM_PROMPT = dedent`
    You review the table of contents that was extracted automatically from a book (EPUB or PDF).

    Return JSON that follows the provided schema. Return exactly one entry for every input entry, in the same order, with the same id.

    You may fix title typos, OCR errors, letter case, spacing, punctuation, and the hierarchy depth.
    Do not add, remove, merge, split or reorder entries.
    Do not translate titles. Keep the author's language.
    depth is 1 for a top-level chapter, 2 for a section inside it, and so on.
    Preserve the existing hierarchy when it is already correct.
    Keep the input title unchanged unless there is a clear correction to make.
`;

function normalizeTitle(value) {
    return String(value ?? "")
        .replace(/\s+/g, " ")
        .trim();
}

// Flatten in pre-order and give every entry a sequential id so the LLM can
// refer to entries without seeing slugs or HTML anchors.
export function listTocEntries(nodes) {
    let position = 0;

    const walk = (items, depth) => {
        if (!Array.isArray(items)) return [];

        return items.flatMap((node) => {
            const title = normalizeTitle(node?.title);

            if (title === "") {
                return walk(node?.children ?? [], depth);
            }

            const id = `e${position++}`;
            const current = {
                id,
                title,
                depth,
                entry: node,
            };

            return [current, ...walk(node?.children ?? [], depth + 1)];
        });
    };

    return walk(nodes, 1);
}

export function buildTocReviewPrompt({ bookTitle, toc }) {
    const flat = listTocEntries(toc);
    const maxDepth = Math.max(6, ...flat.map((entry) => entry.depth));
    const promptEntries = flat.map(({ id, title, depth }) => ({ id, title, depth }));
    const schema = {
        type: "object",
        properties: {
            entries: {
                type: "array",
                items: {
                    type: "object",
                    properties: {
                        id: { type: "string", title: "Id" },
                        title: { type: "string", title: "Title" },
                        depth: { type: "integer", title: "Depth", minimum: 1, maximum: maxDepth },
                    },
                    required: ["id", "title", "depth"],
                    additionalProperties: false,
                    title: "Entry",
                },
                title: "Entries",
            },
        },
        required: ["entries"],
        additionalProperties: false,
        title: "TocReview",
    };
    const responseFormat = {
        type: "json_schema",
        json_schema: {
            name: TOC_REVIEW_SCHEMA_NAME,
            strict: true,
            schema,
        },
    };
    const maxTokens = Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, flat.length * OUTPUT_TOKENS_PER_ENTRY));

    return {
        entries: flat,
        maxTokens,
        responseFormat,
        messages: [
            { role: "system", content: SYSTEM_PROMPT },
            {
                role: "user",
                content: JSON.stringify({
                    title: normalizeTitle(bookTitle),
                    entries: promptEntries,
                }),
            },
        ],
    };
}

export function isTruncatedTocReviewResponse(response) {
    return response?.finish_reason === "length" || typeof response?.text !== "string" || response.text.trim() === "";
}

export function truncatedTocReviewError({ finishReason, outputTokens = 0, maxTokens }) {
    const reason = finishReason === "length" ? "finish_reason=length" : `finish_reason=${finishReason ?? "unknown"}`;

    return new NonRetryableJobError(
        `TOC review response is truncated or empty (${reason}, output_tokens=${outputTokens}, max_tokens=${maxTokens})`,
    );
}

export function parseTocReviewJson(text) {
    if (typeof text !== "string" || text.trim() === "") {
        throw new Error("TOC review response is empty");
    }

    try {
        return JSON.parse(text);
    } catch (error) {
        throw new Error(`TOC review response is not valid JSON: ${error.message}`, { cause: error });
    }
}

function entryWithoutTitleAndChildren(entry) {
    return Object.fromEntries(Object.entries(entry ?? {}).filter(([key]) => key !== "title" && key !== "children"));
}

function normalizeDepthSequence(items) {
    let previousDepth = 0;

    return items.map((item) => {
        const depth = Math.min(Math.max(1, item.depth), previousDepth + 1);
        previousDepth = depth;

        return { ...item, depth };
    });
}

function buildTree(items) {
    // Keep the original entry fields (slug, path, href) and update only the
    // title that the review may change.
    const nodes = items.map((item) => ({
        title: item.title,
        ...entryWithoutTitleAndChildren(item.raw.entry),
    }));
    const parentIndexes = items.map((item, index) => {
        for (let parent = index - 1; parent >= 0; parent--) {
            if (items[parent].depth < item.depth) return parent;
        }

        return null;
    });
    const childrenByParent = new Map();

    for (const [index] of items.entries()) {
        const parent = parentIndexes[index];

        if (parent !== null) {
            const children = childrenByParent.get(parent) ?? [];
            childrenByParent.set(parent, [...children, index]);
        }
    }

    const buildNode = (index) => {
        const node = nodes[index];
        const children = childrenByParent.get(index);

        return children === undefined
            ? node
            : {
                  ...node,
                  children: children.map((childIndex) => buildNode(childIndex)),
              };
    };

    return parentIndexes
        .map((parent, index) => ({ parent, index }))
        .filter(({ parent }) => parent === null)
        .map(({ index }) => buildNode(index));
}

export function validateTocReviewOutput(output, rawToc) {
    if (!output || typeof output !== "object" || Array.isArray(output)) {
        throw new Error("TOC review output must be an object");
    }

    if (!Array.isArray(output.entries)) {
        throw new Error("TOC review output has no entries list");
    }

    const rawEntries = listTocEntries(rawToc);
    const rawIds = new Set(rawEntries.map((entry) => entry.id));

    if (output.entries.length !== rawEntries.length) {
        throw new Error(`TOC review returned ${output.entries.length} entries, expected ${rawEntries.length} entries`);
    }

    const byId = new Map();

    for (const item of output.entries) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
            throw new Error("TOC review entry must be an object");
        }

        if (typeof item.id !== "string" || !rawIds.has(item.id)) {
            throw new Error(`TOC review returned an unknown entry id: ${String(item.id)}`);
        }

        if (byId.has(item.id)) {
            throw new Error(`TOC review returned a duplicate entry id: ${item.id}`);
        }

        if (typeof item.title !== "string" || normalizeTitle(item.title) === "") {
            throw new Error(`TOC review returned an empty title for entry ${item.id}`);
        }

        if (!Number.isInteger(item.depth) || item.depth < 1) {
            throw new Error(`TOC review returned an invalid depth for entry ${item.id}`);
        }

        byId.set(item.id, item);
    }

    const ordered = rawEntries.map((raw) => {
        const item = byId.get(raw.id);

        if (!item) {
            throw new Error(`TOC review output is missing entry ${raw.id}`);
        }

        return {
            raw,
            title: normalizeTitle(item.title),
            depth: item.depth,
        };
    });

    return buildTree(normalizeDepthSequence(ordered));
}

export function parseTocReviewText(text, rawToc) {
    return validateTocReviewOutput(parseTocReviewJson(text), rawToc);
}

export function tocReviewStats({ rawToc, reviewedToc }) {
    const raw = listTocEntries(rawToc);
    const reviewed = listTocEntries(reviewedToc);

    return {
        entries_raw: raw.length,
        entries_reviewed: reviewed.length,
        changed_titles: raw.filter((entry, index) => entry.title !== reviewed[index]?.title).length,
        changed_depths: raw.filter((entry, index) => entry.depth !== reviewed[index]?.depth).length,
    };
}
