import { createApiClient, resolveApiOptions } from "./api-client.js";
import { logger } from "./logger.js";

const REFRESH_PATH = "/api/v1/admin/model-prices/refresh";

export async function runBetaPricingRefresh({ url, token }) {
    const api = createApiClient(resolveApiOptions({ url, token }));
    const result = await api.post(REFRESH_PATH, {});

    logger.info({ jobId: result.jobId }, "Model price refresh queued");

    return result;
}
