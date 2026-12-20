import { sql } from "#lib/server/pg.js";

export async function readCollectionPage(nanoid, viewerUserId) {
    const [row] = await sql.unsafe(
        "SELECT get_collection_page_data(_nanoid => $1::text, _viewer_user_id => $2::text) AS data",
        [nanoid, viewerUserId],
    );

    return row.data;
}

export async function listUserCollections(userId, { limit, offset }) {
    return await sql`
        SELECT c.nanoid,
               c.slug,
               c.title,
               c.draft,
               c.public,
               u.display_name AS owner_display_name,
               (c.owner_user_id = ${userId}) AS is_owner,
               count(ci.node_nanoid)::int AS item_count,
               to_char(c.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
          FROM collections c
          JOIN users u ON u.id = c.owner_user_id
          LEFT JOIN collection_items ci ON ci.collection_id = c.id
         WHERE c.owner_user_id = ${userId}
            OR (NOT c.draft AND c.public)
         GROUP BY c.id, u.display_name
         ORDER BY c.title, c.nanoid
         LIMIT ${limit} OFFSET ${offset}
    `;
}
