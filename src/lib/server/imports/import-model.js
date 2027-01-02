import { NonRetryableJobError } from "#lib/server/jobs/errors.js";
import { createLlmClient, resolveLlmConfig } from "#lib/server/llm.js";

export async function createImportModel({ config = resolveLlmConfig(), importRecord, stageRecord, signal, operation }) {
    return await createLlmClient({
        config,
        attribution: {
            userId: importRecord.owner_user_id ?? null,
            origin: "import",
            operation,
            importId: importRecord.id,
            stageId: stageRecord.id,
        },
        signal,
    });
}

// A job without an API key gives the same error at each try, so the job stops.
export async function createRequiredImportModel({ sourceLabel, ...context }) {
    const config = resolveLlmConfig();

    if (config.api_key === "") {
        throw new NonRetryableJobError(
            `${sourceLabel} needs a language model: SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_LLM_API_KEY is not configured`,
        );
    }

    return await createImportModel({ config, ...context });
}
