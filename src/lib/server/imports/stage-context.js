import { sql } from "#lib/server/pg.js";

export class ImportBreakError extends Error {
    constructor(importId, stage) {
        super(`Break requested for import ${importId} stage ${stage}`);
        this.name = "ImportBreakError";
    }
}

export function createImportStageContext({ importId, importRecord, stageRecord, signal }) {
    return {
        importRecord,
        stageRecord,
        signal,
        async checkpoint() {
            if (signal?.aborted) {
                throw new Error("Job aborted during worker shutdown");
            }

            const [row] = await sql`
                SELECT break_requested_at IS NOT NULL AS requested
                  FROM imports
                 WHERE id = ${importId}::bigint
            `;

            if (row?.requested) {
                throw new ImportBreakError(importId, stageRecord.stage);
            }
        },
    };
}
