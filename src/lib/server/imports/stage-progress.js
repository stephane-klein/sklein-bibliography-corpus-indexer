// Writes the progress of a running stage for the import page.

import { sql } from "#lib/server/pg.js";
import { logger } from "#lib/server/logger.js";

const WRITE_INTERVAL_MS = 2000;

async function saveStageProgress(stageId, progress) {
    await sql`
        UPDATE import_stages
           SET progress = ${sql.json(progress)}
         WHERE id = ${stageId}::bigint
           AND state = 'running'
    `;
}

// Returns { report, flush }. report() never waits and never fails: a progress that cannot be
// written must not stop an import. A new step is written at once. flush() writes the last
// progress and waits for the writes.
export function createStageProgress(
    stageId,
    { save = saveStageProgress, now = Date.now, intervalMs = WRITE_INTERVAL_MS } = {},
) {
    let waiting = null;
    let step = null;
    let writtenAt = -Infinity;
    let writing = Promise.resolve();

    const write = () => {
        const progress = waiting;

        if (!progress) return;

        waiting = null;
        writtenAt = now();
        writing = writing
            .then(() => save(stageId, progress))
            .catch((error) => logger.warn({ err: error, stageId }, "Failed to write the progress of an import stage"));
    };

    return {
        report(progress) {
            const isNewStep = progress.step !== step;

            waiting = progress;
            step = progress.step;

            if (isNewStep || now() - writtenAt >= intervalMs) write();
        },
        async flush() {
            write();
            await writing;
        },
    };
}
