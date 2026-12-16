import { setTimeout as sleep } from "node:timers/promises";

import { sql } from "#lib/server/pg.js";

// Example handler used by test/jobs/db.js. Real handlers are added here.
async function demoWait(payload, { signal, workerId }) {
    const seconds = Number(payload?.seconds ?? 0);

    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60) {
        throw new Error("payload.seconds must be a number between 0 and 60");
    }

    await sleep(seconds * 1000, undefined, { signal });

    return { waitedSeconds: seconds, workerId };
}

// Writes the anonymous active account totals for yesterday (Europe/Paris).
// The upsert on the day column makes the handler safe to replay.
async function statsDaily() {
    const [row] = await sql.unsafe(
        `SELECT upsert_site_daily_stats(
            _day => ((now() AT TIME ZONE 'Europe/Paris')::date - 1)
        ) AS doc`,
    );

    return row.doc;
}

export const JOB_HANDLERS = {
    "demo.wait": demoWait,
    "stats.daily": statsDaily,
};
