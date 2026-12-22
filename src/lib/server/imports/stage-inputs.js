import { sql } from "#lib/server/pg.js";

export async function loadSucceededImportStage(importId, stage) {
    const [row] = await sql`
        SELECT id::text AS id,
               import_id::text AS import_id,
               stage,
               state,
               cache_key,
               artifact_prefix,
               result
          FROM import_stages
         WHERE import_id = ${importId}::bigint
           AND stage = ${stage}
           AND state = 'succeeded'
    `;

    if (!row || row.cache_key === null || row.artifact_prefix === null) {
        throw new Error(`Import ${importId} has no completed ${stage} stage`);
    }

    return row;
}
