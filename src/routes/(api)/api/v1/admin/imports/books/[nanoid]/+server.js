import { logger } from "#lib/server/logger.js";
import { deleteImportObjects } from "#lib/server/imports/cache.js";
import { deleteSourceObject } from "#lib/server/imports/source-copy.js";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import { isImportsStorageConfigured, isStorageConfigured } from "#lib/server/storage.js";
import { requireAdminToken } from "../../../_helpers.js";

const NANOID_PATTERN = /^[0-9a-z]{10}$/;

function deletionError(data, url) {
    if (data?.ok) return null;

    if (data?.reason === "import_has_active_job") {
        return problem(409, "Import has an active job; wait or stop it before deleting the book", url);
    }

    if (data?.reason === "book_already_deleted") {
        return problem(409, "Book is already deleted", url);
    }

    if (data?.reason === "book_not_found" || data?.reason === "import_not_found" || data?.reason === "invalid_nanoid") {
        return problem(404, "Book not found", url);
    }

    return problem(409, `Book deletion refused: ${data?.reason ?? "unknown reason"}`, url);
}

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

export async function DELETE(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const { nanoid } = event.params;

    if (!NANOID_PATTERN.test(nanoid)) {
        return problem(404, "Book not found", event.request.url);
    }

    if (!isImportsStorageConfigured() || !isStorageConfigured()) {
        return problem(503, "Object storage is not configured", event.request.url);
    }

    const [book] = await sql`
        SELECT n.slug,
               n.nanoid,
               i.id::text AS import_id,
               i.state
          FROM hierarchical_content_nodes n
          JOIN imports i ON i.root_nanoid = n.nanoid
         WHERE n.nanoid = ${nanoid}
           AND n.parent_id IS NULL
    `;

    if (!book) {
        return problem(404, "Book not found", event.request.url);
    }

    if (book.state === "running" || (await hasActiveJob(book.import_id))) {
        return problem(409, "Import has an active job; wait or stop it before deleting the book", event.request.url);
    }

    const sourceFiles = await sql`
        SELECT object_key
          FROM content_node_source_files
         WHERE node_slug = ${book.slug}
         ORDER BY object_key
    `;

    let deletedFinalObjects;

    try {
        deletedFinalObjects = await deleteImportObjects({ prefix: `books/${book.slug}/` });

        for (const sourceFile of sourceFiles) {
            await deleteSourceObject(sourceFile.object_key);
        }
    } catch (error) {
        logger.error({ err: error, nanoid, rootSlug: book.slug }, "Could not delete imported book objects");
        return problem(503, "Object storage is unavailable", event.request.url);
    }

    const [row] = await sql.unsafe(
        `SELECT delete_imported_book(
            _nanoid => $1::text
        ) AS data`,
        [nanoid],
    );
    const errorResponse = deletionError(row.data, event.request.url);
    if (errorResponse) return errorResponse;

    const data = {
        ...row.data,
        deleted_final_objects: deletedFinalObjects,
        deleted_source_objects: sourceFiles.length,
    };

    logger.info({ nanoid, rootSlug: book.slug, ...data }, "Imported book deleted");

    return Response.json({
        data,
        _links: {
            self: { href: `/api/v1/admin/imports/books/${nanoid}` },
            imports: { href: "/api/v1/admin/imports" },
        },
    });
}
