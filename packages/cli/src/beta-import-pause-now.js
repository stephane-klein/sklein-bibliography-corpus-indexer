import { createApiClient, resolveApiOptions } from "./api-client.js";
import { logger } from "./logger.js";

export async function runBetaImportPauseNow({ id, url, token }) {
    const api = createApiClient(resolveApiOptions({ url, token }));
    const result = await api.post(`/api/v1/admin/imports/${encodeURIComponent(id)}/pause-now`, {});

    logger.info(
        { importId: id, state: result.state, pauseNowRequested: result.pause_now_requested },
        "Import pause now requested",
    );

    return result;
}
