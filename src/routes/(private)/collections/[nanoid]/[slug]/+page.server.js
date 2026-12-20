import { error, redirect } from "@sveltejs/kit";
import { sql } from "#lib/server/pg.js";
import { getLocale } from "#lib/paraglide/runtime.js";
import { formatDay } from "#lib/shared/format-day.js";

const NANOID_PATTERN = /^[0-9a-z]{10}$/;

export async function load({ params, locals }) {
    if (!locals.user) {
        throw redirect(302, "/login");
    }

    if (!NANOID_PATTERN.test(params.nanoid)) {
        throw error(404, "Collection not found");
    }

    const [row] = await sql.unsafe(
        "SELECT get_collection_page_data(_nanoid => $1::text, _viewer_user_id => $2::text) AS data",
        [params.nanoid, locals.user.id],
    );

    if (!row.data.collection) {
        throw error(404, "Collection not found");
    }

    if (row.data.collection.slug !== params.slug) {
        throw redirect(308, `/collections/${row.data.collection.nanoid}/${row.data.collection.slug}/`);
    }

    const locale = getLocale();

    return {
        collection: row.data.collection,
        items: row.data.items,
        createdLabel: formatDay(row.data.collection.created_at, locale),
        updatedLabel: formatDay(row.data.collection.updated_at, locale),
    };
}
