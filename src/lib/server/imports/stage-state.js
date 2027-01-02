import { sql } from "#lib/server/pg.js";
import { IMPORT_STAGES } from "#lib/shared/import-stages.js";

export async function startImportStage(importId, stage) {
    const [row] = await sql.unsafe(
        `SELECT start_import_stage(
            _import_id => $1::bigint,
            _stage => $2::text
        ) AS data`,
        [importId, stage],
    );

    return row.data;
}

export async function completeImportStage({ importId, stage, cacheKey, artifactPrefix, result, metadata }) {
    const [row] = await sql.unsafe(
        `SELECT complete_import_stage_and_enqueue_next(
            _import_id => $1::bigint,
            _stage => $2::text,
            _cache_key => $3::text,
            _artifact_prefix => $4::text,
            _result => $5::jsonb,
            _handled_stages => $6::text[],
            _title => $7::text,
            _title_slug => $8::text,
            _root_slug => $9::text,
            _slug_conflict_root_nanoid => $10::text,
            _authors_confirmation_required => $11::boolean
        ) AS data`,
        [
            importId,
            stage,
            cacheKey,
            artifactPrefix,
            sql.json(result ?? {}),
            IMPORT_STAGES,
            metadata?.title ?? null,
            metadata?.title_slug ?? null,
            metadata?.root_slug ?? null,
            metadata?.slug_conflict_root_nanoid ?? null,
            metadata?.authors_confirmation_required === true,
        ],
    );

    return row.data;
}

export async function failImportStage(importId, stage, error) {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);

    await sql.unsafe(
        `SELECT fail_import_stage(
            _import_id => $1::bigint,
            _stage => $2::text,
            _error => $3::text
        ) AS data`,
        [importId, stage, message],
    );
}

export async function pauseImportStageNow(importId, stage) {
    const [row] = await sql.unsafe(
        `SELECT pause_import_stage_now(
            _import_id => $1::bigint,
            _stage => $2::text
        ) AS data`,
        [importId, stage],
    );

    return row.data;
}
