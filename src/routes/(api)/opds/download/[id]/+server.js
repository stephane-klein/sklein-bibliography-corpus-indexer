import { recordDocumentAccess } from "#lib/server/document-stats.js";
import { requireOpdsUser } from "#lib/server/opds-auth.js";
import { problem } from "#lib/server/problem.js";
import { findSourceFile, streamSourceFile } from "#lib/server/source-files.js";

export async function GET(event) {
    const auth = await requireOpdsUser(event);

    if (auth.response) {
        return auth.response;
    }

    const id = Number(event.params.id);

    if (!Number.isInteger(id) || id <= 0) {
        return problem(404, "Source file not found", event.request.url);
    }

    const file = await findSourceFile({ id });

    if (!file) {
        return problem(404, "Source file not found", event.request.url);
    }

    const response = await streamSourceFile(event, file);

    if (response.ok) {
        await recordDocumentAccess({
            nodeSlug: file.node_slug,
            channel: "opds",
            userId: auth.user?.id ?? null,
        });
    }

    return response;
}
