import { sql } from "#lib/server/pg.js";
import { requireAdminToken } from "../_helpers.js";

export async function GET(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const pageSize = Math.min(parseInt(event.url.searchParams.get("page_size") || "50", 10), 100);
    const offset = Math.max(parseInt(event.url.searchParams.get("offset") || "0", 10), 0);

    const [row] = await sql.unsafe(
        `SELECT get_admin_invitations_page_data(_limit => $1::int, _offset => $2::int) AS data`,
        [pageSize, offset],
    );

    return Response.json({
        data: row.data.invitations,
        total: row.data.total,
        _links: {
            self: { href: "/api/v1/admin/invitations" },
        },
    });
}
