import { logger } from "#lib/server/logger.js";
import { sql } from "#lib/server/pg.js";
import { deleteImportObjects } from "./cache.js";
import { publicationFolder } from "./publication-folder.js";
import { deleteSourceObject } from "./source-copy.js";
import { isImportsStorageConfigured, isStorageConfigured } from "#lib/server/storage.js";

const NANOID_PATTERN = /^[0-9a-z]{10}$/;

async function hasActiveJob(importId) {
    const [row] = await sql`
        SELECT EXISTS (
            SELECT 1
              FROM jobs
             WHERE kind = 'import.stage'
               AND state IN ('pending', 'running')
               AND payload->>'importId' = ${importId}::text
        ) AS active
    `;

    return row.active === true;
}

function failure(status, reason, detail) {
    return { ok: false, status, reason, detail };
}

export async function deleteImportedBook(nanoid) {
    if (!NANOID_PATTERN.test(nanoid ?? "")) {
        return failure(404, "book_not_found", "Book not found");
    }

    if (!isImportsStorageConfigured() || !isStorageConfigured()) {
        return failure(503, "storage_unavailable", "Object storage is not configured");
    }

    const [book] = await sql`
        SELECT n.slug,
               n.nanoid,
               n.source_kind,
               i.id::text AS import_id,
               i.state
          FROM hierarchical_content_nodes n
          JOIN imports i ON i.root_nanoid = n.nanoid
         WHERE n.nanoid = ${nanoid}
           AND n.parent_id IS NULL
    `;

    if (!book) {
        return failure(404, "book_not_found", "Book not found");
    }

    if (book.state === "running" || (await hasActiveJob(book.import_id))) {
        return failure(
            409,
            "import_has_active_job",
            "Import has an active job; wait or stop it before deleting the book",
        );
    }

    const sourceFiles = await sql`
        SELECT object_key
          FROM content_node_source_files
         WHERE node_slug = ${book.slug}
         ORDER BY object_key
    `;

    let deletedFinalObjects;

    try {
        deletedFinalObjects = await deleteImportObjects({
            prefix: `${publicationFolder({ sourceKind: book.source_kind, slug: book.slug })}/`,
        });

        for (const sourceFile of sourceFiles) {
            await deleteSourceObject(sourceFile.object_key);
        }
    } catch (error) {
        logger.error({ err: error, nanoid, rootSlug: book.slug }, "Could not delete imported book objects");
        return failure(503, "storage_unavailable", "Object storage is unavailable");
    }

    const [row] = await sql.unsafe(
        `SELECT delete_imported_book(
            _nanoid => $1::text
        ) AS data`,
        [nanoid],
    );
    const data = row.data;

    if (!data?.ok) {
        if (data?.reason === "import_has_active_job") {
            return failure(
                409,
                "import_has_active_job",
                "Import has an active job; wait or stop it before deleting the book",
            );
        }

        if (data?.reason === "book_already_deleted") {
            return failure(409, "book_already_deleted", "Book is already deleted");
        }

        if (
            data?.reason === "book_not_found" ||
            data?.reason === "import_not_found" ||
            data?.reason === "invalid_nanoid"
        ) {
            return failure(404, "book_not_found", "Book not found");
        }

        return failure(409, data?.reason ?? "unknown", `Book deletion refused: ${data?.reason ?? "unknown reason"}`);
    }

    const result = {
        ...data,
        deleted_final_objects: deletedFinalObjects,
        deleted_source_objects: sourceFiles.length,
    };

    logger.info({ nanoid, rootSlug: book.slug, ...result }, "Imported book deleted");

    return { ok: true, status: 200, data: result };
}
