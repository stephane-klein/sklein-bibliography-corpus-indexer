import { createApiClient, resolveApiOptions } from "./api-client.js";
import { logger } from "./logger.js";

export async function runBetaImportBreak({ id, url, token }) {
    const api = createApiClient(resolveApiOptions({ url, token }));
    const result = await api.post(`/api/v1/admin/imports/${encodeURIComponent(id)}/break`, {});

    logger.info(
        { importId: id, state: result.state, breakRequested: result.break_requested },
        "Import break requested",
    );

    return result;
}
