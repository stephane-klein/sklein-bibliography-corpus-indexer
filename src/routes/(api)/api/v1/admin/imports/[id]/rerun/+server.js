import { safeParse } from "valibot";
import { sql } from "#lib/server/pg.js";
import { problem } from "#lib/server/problem.js";
import { importRerunSchema } from "#lib/server/api-schemas/import.js";
import { handledImportStages } from "#lib/server/imports/stage-runner.js";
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

    const parsed = safeParse(importRerunSchema, body);

    if (!parsed.success) {
        return problem(422, parsed.issues[0].message, event.request.url);
    }

    const [row] = await sql.unsafe(
        `SELECT rerun_import_from_stage(
            _import_id => $1::bigint,
            _from_stage => $2::text,
            _handled_stages => $3::text[]
        ) AS data`,
        [id, parsed.output.from_stage ?? "metadata", handledImportStages()],
    );
    const errorResponse = importActionError(row.data, event.request.url);
    if (errorResponse) return errorResponse;

    return Response.json({
        data: row.data,
        _links: {
            self: { href: `/api/v1/admin/imports/${id}/rerun` },
            import: { href: `/api/v1/admin/imports/${id}` },
        },
    });
}
