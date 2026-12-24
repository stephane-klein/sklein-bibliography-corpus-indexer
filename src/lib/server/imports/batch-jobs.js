import { cancelJobBatch } from "#lib/server/jobs/batches.js";
import { loadImportRecord, loadImportStage } from "./stage-inputs.js";
import { createImportStageContext } from "./stage-context.js";
import { pauseImportTask } from "./tasks.js";
import { failImportStage, pauseImportStageNow } from "./stage-state.js";

export function readBatchJobPayload(payload, { expectedStage, requirePath = false, requirePosition = false } = {}) {
    const importId = String(payload?.importId ?? "");
    const stage = payload?.stage;

    if (!/^[1-9][0-9]*$/.test(importId)) {
        throw new Error("payload.importId must be a positive integer string");
    }

    if (stage !== expectedStage) {
        throw new Error(`payload.stage must be ${expectedStage}, got: ${stage}`);
    }

    const result = { importId, stage };

    if (requirePath) {
        const path = payload?.path;

        if (typeof path !== "string" || path === "" || path.startsWith("/") || path.includes("\\")) {
            throw new Error("payload.path must be a non-empty relative path");
        }

        if (path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) {
            throw new Error(`payload.path is not a safe relative path: ${path}`);
        }

        result.path = path;
    }

    if (requirePosition) {
        const position = payload?.position;

        if (!Number.isInteger(position) || position < 0) {
            throw new Error("payload.position must be a non-negative integer");
        }

        result.position = position;
    }

    if (payload?.batchId !== undefined) {
        const batchId = String(payload.batchId);

        if (!/^[1-9][0-9]*$/.test(batchId)) {
            throw new Error("payload.batchId must be a positive integer string");
        }

        result.batchId = batchId;
    }

    return result;
}

export async function loadBatchJobContext({ importId, stage, signal }) {
    const [importRecord, stageRecord] = await Promise.all([
        loadImportRecord(importId),
        loadImportStage(importId, stage),
    ]);

    return createImportStageContext({ importId, importRecord, stageRecord, signal });
}

export async function handleBatchChildPauseNow({ stageId, positions, importId, stage, batchId }) {
    for (const position of positions) {
        await pauseImportTask({ stageId, position });
    }

    if (batchId) {
        await cancelJobBatch(batchId);
    }

    await pauseImportStageNow(importId, stage);
}

export async function handleBatchFinalizerError(error, { importId, stage, job }) {
    if (job && job.attempts >= job.max_attempts) {
        await failImportStage(importId, stage, error);
    }
}
