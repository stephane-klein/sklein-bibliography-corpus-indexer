import { sql } from "#lib/server/pg.js";
import { validateSourceFileName } from "#lib/server/storage.js";
import { IMPORT_STAGES, isImportStage } from "#lib/shared/import-stages.js";

function parseBooleanFlag(searchParams, name, defaultValue) {
    if (!searchParams.has(name)) return { ok: true, value: defaultValue };

    const value = (searchParams.get(name) ?? "").trim().toLowerCase();

    if (value === "1" || value === "true") return { ok: true, value: true };
    if (value === "0" || value === "false") return { ok: true, value: false };

    return { ok: false, detail: `${name} must be 0 or 1` };
}

function parseOptionalPositiveInteger(searchParams, name) {
    const raw = (searchParams.get(name) ?? "").trim();

    if (!searchParams.has(name) || raw === "") return { ok: true, value: null };

    if (!/^\d+$/.test(raw)) return { ok: false, detail: `${name} must be a positive integer` };

    const value = Number(raw);

    if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) {
        return { ok: false, detail: `${name} must be a positive integer` };
    }

    return { ok: true, value };
}

export function parseImportCreateQuery(searchParams) {
    const fileName = (searchParams.get("file_name") ?? "").trim();
    const contentType = validateSourceFileName(fileName);

    if (!contentType) {
        return { ok: false, detail: "file_name must be a single .epub or .pdf file name" };
    }

    const tocReview = parseBooleanFlag(searchParams, "toc_review", true);
    if (!tocReview.ok) return tocReview;

    const markdownClean = parseBooleanFlag(searchParams, "markdown_clean", true);
    if (!markdownClean.ok) return markdownClean;

    const batch = parseBooleanFlag(searchParams, "batch", false);
    if (!batch.ok) return batch;

    const pauseAt = (searchParams.get("pause_at") ?? "").trim();
    if (pauseAt !== "" && !isImportStage(pauseAt)) {
        return { ok: false, detail: `pause_at must be one of: ${IMPORT_STAGES.join(", ")}` };
    }

    const maxDocuments = parseOptionalPositiveInteger(searchParams, "max_documents");
    if (!maxDocuments.ok) return maxDocuments;

    const maxChunksPerDocument = parseOptionalPositiveInteger(searchParams, "max_chunks_per_document");
    if (!maxChunksPerDocument.ok) return maxChunksPerDocument;

    return {
        ok: true,
        value: {
            fileName,
            contentType,
            tocReviewEnabled: tocReview.value,
            markdownCleanEnabled: markdownClean.value,
            llmBatchEnabled: batch.value,
            pauseAtStage: pauseAt === "" ? null : pauseAt,
            maxDocuments: maxDocuments.value,
            maxChunksPerDocument: maxChunksPerDocument.value,
        },
    };
}

export async function findExistingImportBySha(sourceSha256, { db = sql } = {}) {
    const [row] = await db`
        SELECT id::text AS import_id, root_nanoid, root_slug, title, state
          FROM imports
         WHERE source_sha256 = ${sourceSha256}
           AND root_deleted_at IS NULL
         LIMIT 1
    `;

    return row ?? null;
}

export async function findExistingSourceFileBySha(sourceSha256, { db = sql } = {}) {
    const [row] = await db`
        SELECT f.node_slug, f.file_name, n.nanoid AS root_nanoid, n.title
          FROM content_node_source_files f
          LEFT JOIN hierarchical_content_nodes n
            ON n.slug = f.node_slug
           AND n.parent_id IS NULL
         WHERE f.sha256 = ${sourceSha256}
         LIMIT 1
    `;

    return row ?? null;
}

export function duplicateShaDetail({ existingImport = null, existingBook = null } = {}) {
    if (existingImport) {
        const label = existingImport.root_slug ?? existingImport.title;

        return `An import with the same SHA-256 already exists: import #${existingImport.import_id} (${existingImport.state}${label ? `, ${label}` : ""}). Delete the book or rerun the existing import from a stage.`;
    }

    if (existingBook) {
        const label = existingBook.node_slug ?? existingBook.root_nanoid ?? "existing book";

        return `A book with the same SHA-256 already exists: ${label}${existingBook.root_nanoid ? ` (${existingBook.root_nanoid})` : ""}. Delete the book or rerun the existing import from a stage.`;
    }

    return "A book with the same SHA-256 already exists. Delete the book or rerun the existing import from a stage.";
}

export async function reserveImportId({ db = sql } = {}) {
    const [row] = await db`SELECT nextval(pg_get_serial_sequence('imports', 'id'))::text AS id`;

    return row.id;
}
