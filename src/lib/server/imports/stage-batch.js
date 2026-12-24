import { sql } from "#lib/server/pg.js";

export function buildImportStageBatchKey({ importId, stage, previousBatchId }) {
    return `import:${importId}:${stage}:${previousBatchId ?? "0"}`;
}

export async function startImportStageBatch({
    importId,
    stage,
    batchKey,
    cacheKey,
    artifactPrefix,
    jobKind,
    jobQueue,
    jobs,
    finalizeKind,
    finalizeQueue,
    finalizePayload,
    cancelPendingOnFailure = true,
}) {
    const [row] = await sql.unsafe(
        `SELECT start_import_stage_batch(
            _import_id => $1::bigint,
            _stage => $2::text,
            _batch_key => $3::text,
            _cache_key => $4::text,
            _artifact_prefix => $5::text,
            _job_kind => $6::text,
            _job_queue => $7::text,
            _jobs => $8::jsonb,
            _finalize_kind => $9::text,
            _finalize_queue => $10::text,
            _finalize_payload => $11::jsonb,
            _cancel_pending_on_failure => $12::boolean
        ) AS data`,
        [
            importId,
            stage,
            batchKey,
            cacheKey,
            artifactPrefix,
            jobKind,
            jobQueue,
            sql.json(jobs),
            finalizeKind,
            finalizeQueue,
            sql.json(finalizePayload),
            cancelPendingOnFailure,
        ],
    );

    return row.data;
}
