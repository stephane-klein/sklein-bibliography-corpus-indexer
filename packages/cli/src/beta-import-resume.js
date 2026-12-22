import { createApiClient, resolveApiOptions } from "./api-client.js";
import { logger } from "./logger.js";

export async function runBetaImportResume({ id, url, token }) {
    const api = createApiClient(resolveApiOptions({ url, token }));
    const result = await api.post(`/api/v1/admin/imports/${encodeURIComponent(id)}/resume`, {});

    logger.info({ importId: id, state: result.state, nextStage: result.next_stage }, "Import resumed");

    return result;
}
