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

export async function planImportTasks({ stageId, tasks }) {
    const [row] = await sql.unsafe(
        `SELECT plan_import_tasks(
            _stage_id => $1::bigint,
            _tasks => $2::jsonb
        ) AS count`,
        [stageId, sql.json(tasks)],
    );

    return row.count;
}

export async function loadImportTasks(stageId) {
    return await sql`
        SELECT id::text AS id,
               stage_id::text AS stage_id,
               parent_task_id::text AS parent_task_id,
               position,
               title,
               state,
               cache_key,
               result,
               error
          FROM import_tasks
         WHERE stage_id = ${stageId}::bigint
         ORDER BY position
    `;
}

export async function pauseImportTask({ stageId, position }) {
    const [row] = await sql.unsafe(
        `SELECT pause_import_task(
            _stage_id => $1::bigint,
            _position => $2::int
        ) AS data`,
        [stageId, position],
    );

    return row.data;
}
