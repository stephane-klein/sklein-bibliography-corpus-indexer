import { sql } from "#lib/server/pg.js";

export async function runConfirmImportSlug({ importId, handledStages }) {
    const [row] = await sql.unsafe(
        `SELECT confirm_import_slug(
            _import_id => $1::bigint,
            _handled_stages => $2::text[]
        ) AS data`,
        [importId, handledStages],
    );

    return row.data;
}

export async function runConfirmImportAuthors({ importId, authors, handledStages }) {
    const [row] = await sql.unsafe(
        `SELECT confirm_import_authors(
            _import_id => $1::bigint,
            _authors => $2::text[],
            _handled_stages => $3::text[]
        ) AS data`,
        [importId, authors, handledStages],
    );

    return row.data;
}

export async function runPauseImportBeforeStage({ importId, stage }) {
    const [row] = await sql.unsafe(
        `SELECT pause_import_before_stage(
            _import_id => $1::bigint,
            _stage => $2::text
        ) AS data`,
        [importId, stage],
    );

    return row.data;
}

export async function runPauseImportNow({ importId }) {
    const [row] = await sql.unsafe(
        `SELECT request_import_pause_now(
            _import_id => $1::bigint
        ) AS data`,
        [importId],
    );

    return row.data;
}

export async function runCancelImport({ importId }) {
    const [row] = await sql.unsafe(
        `SELECT cancel_import(
            _import_id => $1::bigint
        ) AS data`,
        [importId],
    );

    return row.data;
}

export async function runResumeImportStage({ importId, handledStages }) {
    const [row] = await sql.unsafe(
        `SELECT resume_import_stage(
            _import_id => $1::bigint,
            _handled_stages => $2::text[]
        ) AS data`,
        [importId, handledStages],
    );

    return row.data;
}

export async function runRerunImportFromStage({ importId, fromStage, handledStages }) {
    const [row] = await sql.unsafe(
        `SELECT rerun_import_from_stage(
            _import_id => $1::bigint,
            _from_stage => $2::text,
            _handled_stages => $3::text[]
        ) AS data`,
        [importId, fromStage, handledStages],
    );

    return row.data;
}

export async function runRemoveImportTestLimits({ importId, handledStages }) {
    const [row] = await sql.unsafe(
        `SELECT remove_import_test_limits(
            _import_id => $1::bigint,
            _handled_stages => $2::text[]
        ) AS data`,
        [importId, handledStages],
    );

    return row.data;
}
