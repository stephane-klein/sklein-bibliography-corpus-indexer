import { redirect } from "@sveltejs/kit";
import { sql } from "#lib/server/pg.js";
import { getLocale } from "#lib/paraglide/runtime.js";
import { formatDay } from "#lib/shared/format-day.js";

const PAGE_SIZE = 18;

export async function load({ url, locals }) {
    if (!locals.user) {
        throw redirect(302, "/login");
    }

    const rawPage = url.searchParams.get("page");
    const requestedPage = rawPage !== null && /^[0-9]+$/.test(rawPage) ? Number(rawPage) : 1;
    const [row] = await sql.unsafe(
        "SELECT get_collections_page_data(_viewer_user_id => $1::text, _page => $2::int, _page_size => $3::int) AS data",
        [locals.user.id, requestedPage, PAGE_SIZE],
    );
    const locale = getLocale();

    return {
        collections: row.data.collections.map((collection) => ({
            ...collection,
            created_label: formatDay(collection.created_at, locale),
            updated_label: formatDay(collection.updated_at, locale),
        })),
        page: row.data.page,
        pageSize: row.data.page_size,
        total: row.data.total,
        totalPages: row.data.total_pages,
    };
}
