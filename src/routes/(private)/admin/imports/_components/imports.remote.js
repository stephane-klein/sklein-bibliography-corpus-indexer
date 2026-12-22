import { getRequestEvent, query } from "$app/server";

import { sql } from "#lib/server/pg.js";
import { requireAdminSession } from "#lib/server/imports/remote-session.js";

const POLL_INTERVAL_MS = 2000;
const PAGE_SIZE = 50;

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

export const getImports = query.live(async function* () {
    requireAdminSession();

    const { request } = getRequestEvent();

    while (!request.signal.aborted) {
        const [row] = await sql.unsafe(
            `SELECT get_imports_page_data(
                _limit => $1::int,
                _offset => $2::int
            ) AS data`,
            [PAGE_SIZE, 0],
        );

        yield row.data;
        await sleep(POLL_INTERVAL_MS, request.signal);
    }
});
