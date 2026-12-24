import { sql } from "#lib/server/pg.js";

export async function loadJobBatch(batchId) {
    const [row] = await sql.unsafe(
        `SELECT get_job_batch(
            _batch_id => $1::bigint
        ) AS data`,
        [batchId],
    );

    return row?.data ?? null;
}

export async function cancelJobBatch(batchId) {
    const [row] = await sql.unsafe(
        `SELECT cancel_job_batch(
            _batch_id => $1::bigint
        ) AS data`,
        [batchId],
    );

    return row?.data ?? null;
}
