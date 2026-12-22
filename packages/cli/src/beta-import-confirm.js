import { createApiClient, resolveApiOptions } from "./api-client.js";
import { logger } from "./logger.js";

export async function runBetaImportConfirm({ id, url, token }) {
    const api = createApiClient(resolveApiOptions({ url, token }));
    const result = await api.post(`/api/v1/admin/imports/${encodeURIComponent(id)}/confirm`, {});

    logger.info({ importId: id, state: result.state, nextStage: result.next_stage }, "Import slug confirmed");

    return result;
}
