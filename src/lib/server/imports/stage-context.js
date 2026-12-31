import { sql } from "#lib/server/pg.js";

import { createStageProgress } from "./stage-progress.js";

export class ImportPauseNowError extends Error {
    constructor(importId, stage) {
        super(`Pause now requested for import ${importId} stage ${stage}`);
        this.name = "ImportPauseNowError";
    }
}

export class ImportCancelledError extends Error {
    constructor(importId, stage) {
        super(`Import ${importId} cancelled during stage ${stage}`);
        this.name = "ImportCancelledError";
    }
}

export function createImportStageContext({ importId, importRecord, stageRecord, signal }) {
    const progress = createStageProgress(stageRecord.id);

    return {
        importRecord,
        stageRecord,
        signal,
        reportProgress: progress.report,
        flushProgress: progress.flush,
        async checkpoint() {
            if (signal?.aborted) {
                throw new Error("Job aborted during worker shutdown");
            }

            const [row] = await sql`
                SELECT state, pause_now_requested_at IS NOT NULL AS pause_now_requested
                  FROM imports
                 WHERE id = ${importId}::bigint
            `;

            if (row?.state === "cancelled") {
                throw new ImportCancelledError(importId, stageRecord.stage);
            }

            if (row?.pause_now_requested) {
                throw new ImportPauseNowError(importId, stageRecord.stage);
            }
        },
    };
}
