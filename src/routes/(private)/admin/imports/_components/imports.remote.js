import * as v from "valibot";
import { getRequestEvent, query } from "$app/server";

import { sql } from "#lib/server/pg.js";
import { requireAdminSession } from "#lib/server/imports/remote-session.js";
import { IMPORTS_PAGE_SIZE, importsTotalPages } from "./imports-page.js";

const POLL_INTERVAL_MS = 5000;
const pageSchema = v.pipe(v.number(), v.integer(), v.minValue(1));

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

export const getImports = query.live(pageSchema, async function* (page) {
    requireAdminSession();

    const { request } = getRequestEvent();
    const offset = (page - 1) * IMPORTS_PAGE_SIZE;

    while (!request.signal.aborted) {
        const [row] = await sql.unsafe(
            `SELECT get_imports_page_data(
                _limit => $1::int,
                _offset => $2::int
            ) AS data`,
            [IMPORTS_PAGE_SIZE, offset],
        );

        yield {
            ...row.data,
            page,
            totalPages: importsTotalPages(row.data.total),
        };
        await sleep(POLL_INTERVAL_MS, request.signal);
    }
});
