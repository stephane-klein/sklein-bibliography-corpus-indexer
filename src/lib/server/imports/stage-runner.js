import { sql } from "#lib/server/pg.js";
import { isImportStage } from "#lib/shared/import-stages.js";
import { runMetadataStage } from "./metadata-stage.js";

const STAGE_HANDLERS = {
    metadata: runMetadataStage,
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

async function startStage(importId, stage) {
    const [row] = await sql.unsafe(
        `SELECT start_import_stage(
            _import_id => $1::bigint,
            _stage => $2::text
        ) AS data`,
        [importId, stage],
    );

    return row.data;
}

async function completeStage(importId, stage, outcome) {
    const [row] = await sql.unsafe(
        `SELECT complete_import_stage_and_enqueue_next(
            _import_id => $1::bigint,
            _stage => $2::text,
            _cache_key => $3::text,
            _artifact_prefix => $4::text,
            _result => $5::jsonb,
            _handled_stages => $6::text[],
            _title => $7::text,
            _title_slug => $8::text,
            _root_slug => $9::text,
            _slug_conflict_root_nanoid => $10::text
        ) AS data`,
        [
            importId,
            stage,
            outcome.cacheKey,
            outcome.artifactPrefix,
            sql.json(outcome.result ?? {}),
            handledImportStages(),
            outcome.metadata?.title ?? null,
            outcome.metadata?.title_slug ?? null,
            outcome.metadata?.root_slug ?? null,
            outcome.metadata?.slug_conflict_root_nanoid ?? null,
        ],
    );

    return row.data;
}

async function failStage(importId, stage, error) {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);

    await sql.unsafe(
        `SELECT fail_import_stage(
            _import_id => $1::bigint,
            _stage => $2::text,
            _error => $3::text
        ) AS data`,
        [importId, stage, message],
    );
}

function createStageContext({ importRecord, stageRecord, signal }) {
    return {
        importRecord,
        stageRecord,
        async checkpoint() {
            if (signal?.aborted) {
                throw new Error("Job aborted during worker shutdown");
            }
        },
    };
}

export async function runImportStage(payload, { signal } = {}) {
    const { importId, stage } = readJobPayload(payload);
    const started = await startStage(importId, stage);

    if (started.status !== "running") {
        return { status: started.status, importId, stage };
    }

    const handler = STAGE_HANDLERS[stage];

    if (!handler) {
        const error = new Error(`No handler for import stage: ${stage}`);
        await failStage(importId, stage, error);
        throw error;
    }

    const context = createStageContext({
        importRecord: started.import,
        stageRecord: started.stage,
        signal,
    });

    try {
        const outcome = await handler(context);
        const completed = await completeStage(importId, stage, outcome);

        return { status: "completed", importId, stage, result: completed };
    } catch (error) {
        await failStage(importId, stage, error);
        throw error;
    }
}
