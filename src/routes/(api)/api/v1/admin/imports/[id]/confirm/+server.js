import { problem } from "#lib/server/problem.js";
import { runConfirmImportSlug } from "#lib/server/imports/actions.js";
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

    const data = await runConfirmImportSlug({ importId: id, handledStages: handledImportStages() });
    const errorResponse = importActionError(data, event.request.url);
    if (errorResponse) return errorResponse;

    return Response.json({
        data,
        _links: {
            self: { href: `/api/v1/admin/imports/${id}/confirm` },
            import: { href: `/api/v1/admin/imports/${id}` },
        },
    });
}
