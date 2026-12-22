import { createApiClient, resolveApiOptions } from "./api-client.js";
import { logger } from "./logger.js";

export async function runBetaImportPause({ id, stage, url, token }) {
    const api = createApiClient(resolveApiOptions({ url, token }));
    const result = await api.post(`/api/v1/admin/imports/${encodeURIComponent(id)}/pause`, { stage });

    logger.info({ importId: id, state: result.state, pauseAtStage: result.pause_at_stage }, "Import pause requested");

    return result;
}
