import { safeParse } from "valibot";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import { importPauseSchema } from "#lib/server/api-schemas/import.js";
import { requireAdminToken } from "../../../_helpers.js";
import { importActionError } from "../../_helpers.js";

export async function POST(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    const { id } = event.params;

    if (!/^[1-9][0-9]*$/.test(id)) {
        return problem(404, "Import not found", event.request.url);
    }

    let body;

    try {
        body = await event.request.json();
    } catch {
        return problem(400, "Invalid JSON body", event.request.url);
    }

    const parsed = safeParse(importPauseSchema, body);

    if (!parsed.success) {
        return problem(422, parsed.issues[0].message, event.request.url);
    }

    const [row] = await sql.unsafe(
        `SELECT pause_import_before_stage(
            _import_id => $1::bigint,
            _stage => $2::text
        ) AS data`,
        [id, parsed.output.stage],
    );
    const errorResponse = importActionError(row.data, event.request.url);
    if (errorResponse) return errorResponse;

    return Response.json({
        data: row.data,
        _links: {
            self: { href: `/api/v1/admin/imports/${id}/pause` },
            import: { href: `/api/v1/admin/imports/${id}` },
        },
    });
}
