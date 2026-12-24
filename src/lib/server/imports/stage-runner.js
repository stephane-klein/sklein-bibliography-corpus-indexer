import { isImportStage } from "#lib/shared/import-stages.js";
import { runChunksStage } from "./chunks-stage.js";
import { runEmbeddingsStage } from "./embeddings-stage.js";
import { runIndexStage } from "./index-stage.js";
import { runMarkdownCleanStage } from "./markdown-clean-stage.js";
import { runMarkdownStage } from "./markdown-stage.js";
import { runMetadataStage } from "./metadata-stage.js";
import { runTocReviewStage } from "./toc-review-stage.js";
import { ImportCancelledError, ImportPauseNowError, createImportStageContext } from "./stage-context.js";
import { completeImportStage, failImportStage, pauseImportStageNow, startImportStage } from "./stage-state.js";

const STAGE_HANDLERS = {
    metadata: runMetadataStage,
    toc_review: runTocReviewStage,
    markdown: runMarkdownStage,
    markdown_clean: runMarkdownCleanStage,
    chunks: runChunksStage,
    embeddings: runEmbeddingsStage,
    index: runIndexStage,
};

export function handledImportStages() {
    return Object.keys(STAGE_HANDLERS);
}

function readJobPayload(payload) {
    const importId = String(payload?.importId ?? "");
    const stage = payload?.stage;

    if (!/^[1-9][0-9]*$/.test(importId)) {
        throw new Error("payload.importId must be a positive integer string");
    }

    if (!isImportStage(stage)) {
        throw new Error(`payload.stage must be a valid import stage, got: ${stage}`);
    }

    return { importId, stage };
}

export async function runImportStage(payload, { signal } = {}) {
    const { importId, stage } = readJobPayload(payload);
    const started = await startImportStage(importId, stage);

    if (started.status !== "running") {
        return { status: started.status, importId, stage };
    }

    const handler = STAGE_HANDLERS[stage];

    if (!handler) {
        const error = new Error(`No handler for import stage: ${stage}`);
        await failImportStage(importId, stage, error);
        throw error;
    }

    const context = createImportStageContext({
        importId,
        importRecord: started.import,
        stageRecord: started.stage,
        signal,
    });

    try {
        const outcome = await handler(context);

        if (outcome?.deferred) {
            return { status: "delegated", importId, stage, batchId: outcome.batchId ?? null };
        }

        await context.checkpoint();
        const completed = await completeImportStage({
            importId,
            stage,
            cacheKey: outcome.cacheKey,
            artifactPrefix: outcome.artifactPrefix,
            result: outcome.result,
            metadata: outcome.metadata,
        });

        return { status: "completed", importId, stage, result: completed };
    } catch (error) {
        if (error instanceof ImportCancelledError) {
            return { status: "cancelled", reason: "import_cancelled", importId, stage };
        }

        if (error instanceof ImportPauseNowError) {
            const result = await pauseImportStageNow(importId, stage);

            return { status: "paused", reason: "pause_now_requested", importId, stage, result };
        }

        await failImportStage(importId, stage, error);
        throw error;
    }
}
