import { createApiClient, resolveApiOptions } from "./api-client.js";
import { logger } from "./logger.js";
import { normalizeNanoid } from "./nanoid.js";

const SYNC_ENDPOINT = "/api/v1/admin/collections/sync";

// Deletes one collection page by its nanoid. The nanoid is global, so the
// command needs no path and no owner email. The endpoint keeps its item rows
// with the collection, through the ON DELETE CASCADE of collection_items.
export async function runDeleteCollection({ nanoid, url, token, dryRun }) {
    const value = normalizeNanoid(nanoid);

    if (value === null) {
        throw new Error("nanoid must be 10 lowercase base36 characters");
    }

    const api = createApiClient(resolveApiOptions({ url, token }));
    const result = await api.put(SYNC_ENDPOINT, {
        delete: [{ nanoid: value }],
        dry_run: dryRun,
    });

    if (result.deleted === 0) {
        throw new Error(`No collection with nanoid ${value}; nothing deleted`);
    }

    logger.info({ nanoid: value, deleted: result.deleted, dry_run: result.dry_run }, "Collection delete done");

    return result;
}
