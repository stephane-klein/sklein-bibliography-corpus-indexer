import { safeParse } from "valibot";
import { problem } from "#lib/server/problem.js";
import { importCacheClearSchema } from "#lib/server/api-schemas/import.js";
import { clearImportCache } from "#lib/server/imports/cache-clear.js";
import { requireAdminToken } from "../../../../_helpers.js";
import { importActionError } from "../../../_helpers.js";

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

    const parsed = safeParse(importCacheClearSchema, body);

    if (!parsed.success) {
        return problem(422, parsed.issues[0].message, event.request.url);
    }

    const data = await clearImportCache({
        importId: id,
        stage: parsed.output.stage ?? null,
        all: parsed.output.all === true,
        file: parsed.output.file ?? null,
        llm: parsed.output.llm === true,
        dryRun: parsed.output.dry_run === true,
    });
    const errorResponse = importActionError(data, event.request.url);
    if (errorResponse) return errorResponse;

    return Response.json({
        data,
        _links: {
            self: { href: `/api/v1/admin/imports/${id}/cache/clear` },
            import: { href: `/api/v1/admin/imports/${id}` },
        },
    });
}
