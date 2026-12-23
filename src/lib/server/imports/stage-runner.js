import { sql } from "#lib/server/pg.js";
import { isImportStage } from "#lib/shared/import-stages.js";
import { runChunksStage } from "./chunks-stage.js";
import { runEmbeddingsStage } from "./embeddings-stage.js";
import { runIndexStage } from "./index-stage.js";
import { runMarkdownCleanStage } from "./markdown-clean-stage.js";
import { runMarkdownStage } from "./markdown-stage.js";
import { runMetadataStage } from "./metadata-stage.js";
import { runTocReviewStage } from "./toc-review-stage.js";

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

class ImportBreakError extends Error {
    constructor(importId, stage) {
        super(`Break requested for import ${importId} stage ${stage}`);
        this.name = "ImportBreakError";
    }
}

function createStageContext({ importId, importRecord, stageRecord, signal }) {
    return {
        importRecord,
        stageRecord,
        signal,
        async checkpoint() {
            if (signal?.aborted) {
                throw new Error("Job aborted during worker shutdown");
            }

            const [row] = await sql`
                SELECT break_requested_at IS NOT NULL AS requested
                  FROM imports
                 WHERE id = ${importId}::bigint
            `;

            if (row?.requested) {
                throw new ImportBreakError(importId, stageRecord.stage);
            }
        },
    };
}

async function interruptStage(importId, stage) {
    const [row] = await sql.unsafe(
        `SELECT interrupt_import_stage(
            _import_id => $1::bigint,
            _stage => $2::text
        ) AS data`,
        [importId, stage],
    );

    return row.data;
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
        importId,
        importRecord: started.import,
        stageRecord: started.stage,
        signal,
    });

    try {
        const outcome = await handler(context);
        await context.checkpoint();
        const completed = await completeStage(importId, stage, outcome);

        return { status: "completed", importId, stage, result: completed };
    } catch (error) {
        if (error instanceof ImportBreakError) {
            const result = await interruptStage(importId, stage);

            return { status: "paused", reason: "break_requested", importId, stage, result };
        }

        await failStage(importId, stage, error);
        throw error;
    }
}
