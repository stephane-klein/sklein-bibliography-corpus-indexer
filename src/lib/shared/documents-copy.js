import * as yaml from "js-yaml";

// The copy formats offered for the selected documents, in display order.
export const DOCUMENT_COPY_FORMATS = ["json", "yaml", "tsv", "md-items", "md-table"];

const TYPE_LABELS = {
    book: "Book",
    document: "Document",
    summary: "Summary",
    synthesis: "Synthesis",
    analysis: "Analysis",
    comparison: "Comparison",
    translation: "Translation",
    extraction: "Extraction",
    compilation: "Compilation",
    collation: "Collation",
};

const TSV_COLUMNS = [
    "nanoid",
    "title",
    "authors",
    "type",
    "published_at",
    "source_url",
    "source_kind",
    "verification",
    "url",
];

function documentType(document) {
    if (document.derivative_kind) {
        return document.derivative_kind;
    }

    return document.kind === "book" ? "book" : "document";
}

function documentUrl(document, origin) {
    const base = String(origin ?? "").replace(/\/+$/u, "");

    return `${base}/documents/${document.nanoid}/`;
}

// The fields exported for one document: the same shape feeds JSON, YAML and
// TSV. Markdown formats read the same object for their human-readable lines.
export function documentExportFields(document, origin) {
    return {
        nanoid: document.nanoid,
        title: document.title,
        authors: document.authors ?? [],
        type: documentType(document),
        published_at: document.original_published_date ?? null,
        source_url: document.source_url ?? null,
        source_kind: document.source_kind ?? null,
        verification: document.verification_state ?? null,
        url: documentUrl(document, origin),
    };
}

function inlineText(value) {
    return String(value ?? "")
        .replace(/\s+/gu, " ")
        .trim();
}

function markdownCell(value) {
    return inlineText(value).replaceAll("|", "\\|");
}

function tsvCell(value) {
    return String(value ?? "")
        .replace(/[\t\r\n]+/gu, " ")
        .trim();
}

function formatTsv(rows) {
    const lines = rows.map((row) =>
        [
            row.nanoid,
            row.title,
            row.authors.join(", "),
            row.type,
            row.published_at,
            row.source_url,
            row.source_kind,
            row.verification,
            row.url,
        ]
            .map(tsvCell)
            .join("\t"),
    );

    return [TSV_COLUMNS.join("\t"), ...lines].join("\n");
}

function formatMarkdownItem(row) {
    const authors = row.authors.map(inlineText).join(", ");
    const parts = [
        `**${inlineText(row.title)}**`,
        authors,
        `*${TYPE_LABELS[row.type] ?? row.type}*`,
        row.published_at ?? "",
        `[ouvrir](${row.url})`,
    ].filter((part) => part !== "");

    return `- ${parts.join(" — ")}`;
}

function formatMarkdownTable(rows) {
    const header = "| Title | Authors | Type | Published on | Verification | URL |";
    const separator = "| --- | --- | --- | --- | --- | --- |";
    const lines = rows.map((row) => {
        const cells = [
            markdownCell(row.title),
            markdownCell(row.authors.join(", ")),
            TYPE_LABELS[row.type] ?? row.type,
            row.published_at ?? "",
            row.verification ?? "",
            markdownCell(row.url),
        ];

        return `| ${cells.join(" | ")} |`;
    });

    return [header, separator, ...lines].join("\n");
}

export function formatDocumentsCopy(documents, format, origin) {
    const rows = documents.map((document) => documentExportFields(document, origin));

    switch (format) {
        case "json":
            return JSON.stringify(rows, null, 2);
        case "yaml":
            return yaml.dump(rows);
        case "tsv":
            return formatTsv(rows);
        case "md-items":
            return rows.map(formatMarkdownItem).join("\n");
        case "md-table":
            return formatMarkdownTable(rows);
        default:
            throw new Error(`Unknown copy format: ${format}`);
    }
}
