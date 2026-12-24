import dedent from "dedent";

export const MARKDOWN_STRUCTURE_PROMPT_VERSION = "markdown-structure-v1";
export const MARKDOWN_STRUCTURE_SCHEMA_NAME = "markdown_structure";
export const MARKDOWN_STRUCTURE_OPERATION = "markdown_structure";
export const MAX_STRUCTURE_CANDIDATES_PER_REQUEST = 40;

const MIN_OUTPUT_TOKENS = 512;
const MAX_OUTPUT_TOKENS = 8_192;
const OUTPUT_TOKENS_PER_CANDIDATE = 32;

const ROLES = ["quote", "attribution", "pre_title", "heading_1", "heading_2", "heading_3", "heading_4", "normal"];

const SYSTEM_PROMPT = dedent`
    You classify blocks from an EPUB book to recover Markdown structure.

    The candidates come from an HTML and CSS analysis of the book. They are ambiguous blocks, not complete paragraphs.

    Return JSON that follows the provided schema. Return exactly one entry for every candidate, in the same order, with the same id.

    Roles:
    - quote: a block quotation or an epigraph, including an exergue. Use this when the block is set apart from the author's prose and presents quoted words, even without quotation marks.
    - attribution: an author or source line that belongs to a quote or an epigraph.
    - pre_title: a label above a title, such as "Chapter" or "Book I".
    - heading_1, heading_2, heading_3, heading_4: a section or chapter heading, by importance. heading_1 is the highest level.
    - normal: an ordinary paragraph, dedication, table of contents line, copyright line or other layout block that is not a quote or heading.

    Use the text, the surrounding text, the class names and the computed style. Be conservative: choose normal when the evidence is weak. Never rewrite the text.
`;

const RESPONSE_FORMAT = {
    type: "json_schema",
    json_schema: {
        name: MARKDOWN_STRUCTURE_SCHEMA_NAME,
        strict: true,
        schema: {
            type: "object",
            properties: {
                blocks: {
                    type: "array",
                    items: {
                        type: "object",
                        properties: {
                            id: { type: "string", title: "Id" },
                            role: { type: "string", enum: ROLES, title: "Role" },
                        },
                        required: ["id", "role"],
                        additionalProperties: false,
                        title: "Block",
                    },
                    title: "Blocks",
                },
            },
            required: ["blocks"],
            additionalProperties: false,
            title: "MarkdownStructure",
        },
    },
};

const normalizeBookTitle = (value) =>
    String(value ?? "")
        .replace(/\s+/g, " ")
        .trim();

export function chunkStructureCandidates(candidates, maxPerRequest = MAX_STRUCTURE_CANDIDATES_PER_REQUEST) {
    if (!Array.isArray(candidates) || candidates.length === 0) return [];

    const limit =
        Number.isInteger(maxPerRequest) && maxPerRequest > 0 ? maxPerRequest : MAX_STRUCTURE_CANDIDATES_PER_REQUEST;
    const batches = [];

    for (let index = 0; index < candidates.length; index += limit) {
        batches.push(candidates.slice(index, index + limit));
    }

    return batches;
}

export function buildMarkdownStructurePrompt({ bookTitle = "", candidates }) {
    if (!Array.isArray(candidates) || candidates.length === 0) {
        throw new Error("candidates must be a non-empty array");
    }

    const maxTokens = Math.min(
        MAX_OUTPUT_TOKENS,
        Math.max(MIN_OUTPUT_TOKENS, candidates.length * OUTPUT_TOKENS_PER_CANDIDATE),
    );

    return {
        maxTokens,
        responseFormat: RESPONSE_FORMAT,
        messages: [
            { role: "system", content: SYSTEM_PROMPT },
            {
                role: "user",
                content: JSON.stringify({
                    book_title: normalizeBookTitle(bookTitle),
                    candidates,
                }),
            },
        ],
    };
}

export function parseMarkdownStructureJson(text) {
    if (typeof text !== "string" || text.trim() === "") {
        throw new Error("Markdown structure response is empty");
    }

    const cleaned = text
        .trim()
        .replace(/^```[a-z]*\r?\n?/i, "")
        .replace(/\r?\n?```$/, "")
        .trim();

    try {
        return JSON.parse(cleaned);
    } catch (error) {
        throw new Error(`Markdown structure response is not valid JSON: ${error.message}`, { cause: error });
    }
}

export function validateMarkdownStructureOutput(content, candidates) {
    if (!content || typeof content !== "object" || Array.isArray(content)) {
        throw new Error("Markdown structure output must be an object");
    }

    if (!Array.isArray(content.blocks)) {
        throw new Error("Markdown structure output has no blocks list");
    }

    const candidateIds = new Set(candidates.map((candidate) => candidate.id));
    const roles = new Map();

    for (const block of content.blocks) {
        if (!block || typeof block !== "object" || Array.isArray(block)) {
            throw new Error("Markdown structure block must be an object");
        }

        if (typeof block.id !== "string" || !candidateIds.has(block.id)) {
            throw new Error(`Markdown structure returned an unknown candidate id: ${String(block.id)}`);
        }

        if (roles.has(block.id)) {
            throw new Error(`Markdown structure returned a duplicate candidate id: ${block.id}`);
        }

        if (typeof block.role !== "string" || !ROLES.includes(block.role)) {
            throw new Error(
                `Markdown structure returned an invalid role for candidate ${block.id}: ${String(block.role)}`,
            );
        }

        roles.set(block.id, block.role);
    }

    if (roles.size !== candidates.length) {
        throw new Error(`Markdown structure returned ${roles.size} blocks, expected ${candidates.length} blocks`);
    }

    return roles;
}

export function parseMarkdownStructureResponse(text, candidates) {
    return validateMarkdownStructureOutput(parseMarkdownStructureJson(text), candidates);
}
