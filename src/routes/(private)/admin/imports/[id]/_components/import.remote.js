import * as v from "valibot";
import { getRequestEvent, query } from "$app/server";

import { sql } from "#lib/server/pg.js";
import { requireAdminSession } from "#lib/server/imports/remote-session.js";

const POLL_INTERVAL_MS = 1000;
const importIdSchema = v.pipe(v.string(), v.regex(/^[1-9][0-9]*$/, "Import id must be a positive integer"));

function sleep(ms, signal) {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener(
            "abort",
            () => {
                clearTimeout(timer);
                resolve();
            },
            { once: true },
        );
    });
}

export const getImport = query.live(importIdSchema, async function* (importId) {
    requireAdminSession();

    const { request } = getRequestEvent();

    while (!request.signal.aborted) {
        const [row] = await sql.unsafe(
            `SELECT get_import_page_data(
                _import_id => $1::bigint
            ) AS data`,
            [importId],
        );

        yield row.data;
        await sleep(POLL_INTERVAL_MS, request.signal);
    }
});
