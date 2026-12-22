import { sql } from "#lib/server/pg.js";

export async function beginImportTask({ stageId, position, title, cacheKey = null, parentTaskId = null }) {
    const [row] = await sql.unsafe(
        `SELECT begin_import_task(
            _stage_id => $1::bigint,
            _position => $2::int,
            _title => $3::text,
            _cache_key => $4::text,
            _parent_task_id => $5::bigint
        ) AS data`,
        [stageId, position, title, cacheKey, parentTaskId],
    );

    return row.data;
}

export async function finishImportTask({
    stageId,
    position,
    title,
    cacheKey = null,
    state = "succeeded",
    result = {},
    error = null,
}) {
    const [row] = await sql.unsafe(
        `SELECT finish_import_task(
            _stage_id => $1::bigint,
            _position => $2::int,
            _title => $3::text,
            _cache_key => $4::text,
            _state => $5::text,
            _result => $6::jsonb,
            _error => $7::text
        ) AS data`,
        [stageId, position, title, cacheKey, state, sql.json(result), error],
    );

    return row.data;
}
