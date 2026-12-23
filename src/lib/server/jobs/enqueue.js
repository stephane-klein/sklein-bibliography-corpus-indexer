import { sql } from "#lib/server/pg.js";
import { JOB_HANDLERS } from "./handlers.js";
import { queueForJobKind } from "./queues.js";

export async function enqueueJob(kind, payload = {}, { db = sql, transientPayload = {} } = {}) {
    if (!Object.hasOwn(JOB_HANDLERS, kind)) {
        throw new Error(`Unknown job kind: ${kind}`);
    }

    const queue = queueForJobKind(kind);

    const [job] = await db`
        INSERT INTO jobs (
            kind,
            queue,
            payload,
            transient_payload
        )
        VALUES (
            ${kind},
            ${queue},
            ${payload}::jsonb,
            ${transientPayload}::jsonb
        )
        RETURNING
            id::text AS id,
            kind,
            queue,
            state,
            attempts,
            max_attempts,
            last_error,
            result,
            created_at,
            finished_at
    `;

    return job;
}
