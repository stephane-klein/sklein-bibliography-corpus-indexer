import { sql } from "#lib/server/pg.js";

export async function loadImportStage(importId, stage) {
    const [row] = await sql`
        SELECT id::text AS id,
               import_id::text AS import_id,
               stage,
               state,
               cache_key,
               artifact_prefix,
               batch_id::text AS batch_id,
               result
          FROM import_stages
         WHERE import_id = ${importId}::bigint
           AND stage = ${stage}
    `;

    if (!row) {
        throw new Error(`Import ${importId} has no ${stage} stage`);
    }

    return row;
}

export async function loadImportRecord(importId) {
    const [row] = await sql`
        SELECT id::text AS id,
               owner_user_id,
               source_file_name,
               source_content_type,
               source_byte_size,
               source_sha256,
               source_object_key,
               root_nanoid,
               title,
               title_slug,
               root_slug,
               state,
               toc_review_enabled,
               markdown_clean_enabled,
               llm_batch_enabled,
               max_documents,
               max_chunks_per_document
          FROM imports
         WHERE id = ${importId}::bigint
    `;

    if (!row) {
        throw new Error(`Import ${importId} not found`);
    }

    return row;
}

export async function loadSucceededImportStage(importId, stage) {
    const row = await loadImportStage(importId, stage);

    if (row.state !== "succeeded" || row.cache_key === null || row.artifact_prefix === null) {
        throw new Error(`Import ${importId} has no completed ${stage} stage`);
    }

    return row;
}
