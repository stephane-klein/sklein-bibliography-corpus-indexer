import { createApiClient, resolveApiOptions } from "./api-client.js";
import { logger } from "./logger.js";

export async function runBetaImportRerun({ id, fromStage, url, token }) {
    const api = createApiClient(resolveApiOptions({ url, token }));
    const body = fromStage ? { from_stage: fromStage } : {};
    const result = await api.post(`/api/v1/admin/imports/${encodeURIComponent(id)}/rerun`, body);

    logger.info(
        { importId: id, state: result.state, fromStage: result.from_stage, nextStage: result.next_stage },
        "Import rerun requested",
    );

    return result;
}
