import { createApiClient, resolveApiOptions } from "./api-client.js";
import { logger } from "./logger.js";

export async function runBetaImportCacheClear({
    id,
    stage = null,
    all = false,
    file = null,
    llm = false,
    dryRun = false,
    url,
    token,
}) {
    const api = createApiClient(resolveApiOptions({ url, token }));
    const body = {
        ...(all ? { all: true } : { stage }),
        ...(file ? { file } : {}),
        ...(llm ? { llm: true } : {}),
        ...(dryRun ? { dry_run: true } : {}),
    };
    const result = await api.post(`/api/v1/admin/imports/${encodeURIComponent(id)}/cache/clear`, body);

    logger.info(
        {
            importId: id,
            stage: result.stage,
            all: result.all,
            file: result.file,
            llm: result.llm,
            dryRun: result.dry_run,
            matchedObjects: result.matched_objects,
            deletedObjects: result.deleted_objects,
            matchedLlmEntries: result.matched_llm_entries,
            deletedLlmEntries: result.deleted_llm_entries,
        },
        result.dry_run ? "Import cache clear preview" : "Import cache cleared",
    );

    return result;
}
