import { problem } from "#lib/server/problem.js";
import { requireUser } from "#lib/server/auth/require-user.js";
import { recordDocumentAccess } from "#lib/server/document-stats.js";
import { findSourceFile, streamSourceFile } from "#lib/server/source-files.js";
import { isStorageConfigured } from "#lib/server/storage.js";

// The page keeps the trailing slash of every document URL. An endpoint does not
// inherit the page option from the root layout, so it declares its own.
export const trailingSlash = "always";

export async function GET(event) {
    const authError = requireUser(event);

    if (authError) {
        return authError;
    }

    const id = Number(event.params.id);

    if (!Number.isInteger(id) || id <= 0) {
        return problem(404, "Source file not found", event.request.url);
    }

    if (!isStorageConfigured()) {
        return problem(503, "Object storage is not configured", event.request.url);
    }

    const file = await findSourceFile({ id, nanoid: event.params.nanoid });

    if (!file) {
        return problem(404, "Source file not found", event.request.url);
    }

    // The PDF viewer page embeds the file in an iframe. EPUB cannot be rendered
    // by browsers, so it always keeps the attachment disposition.
    const response = await streamSourceFile(event, file, { inline: event.url.searchParams.get("inline") === "1" });

    if (response.ok) {
        await recordDocumentAccess({
            nodeSlug: file.node_slug,
            channel: "source_file",
            userId: event.locals.user.id,
        });
    }

    return response;
}
