import { createApiClient, resolveApiOptions } from "./api-client.js";
import { logger } from "./logger.js";

const NANOID_PATTERN = /^[0-9a-z]{10}$/;

export async function runBetaBookDelete({ nanoid, url, token }) {
    if (typeof nanoid !== "string" || !NANOID_PATTERN.test(nanoid)) {
        throw new Error("Book nanoid must be 10 lowercase base36 characters");
    }

    const api = createApiClient(resolveApiOptions({ url, token }));
    const result = await api.delete(`/api/v1/admin/imports/books/${encodeURIComponent(nanoid)}`, { timeoutMs: 60_000 });

    logger.info(
        {
            nanoid: result.nanoid,
            root_slug: result.root_slug,
            import_id: result.import_id,
            deleted_nodes: result.deleted_nodes,
            deleted_chunks: result.deleted_chunks,
            deleted_source_files: result.deleted_source_files,
        },
        "Imported book deleted",
    );

    return result;
}
