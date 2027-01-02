import { setTimeout as sleep } from "node:timers/promises";
import { Listr } from "listr2";
import { createApiClient, resolveApiOptions } from "./api-client.js";
import { formatPartialImportLimits } from "./import-test-limits.js";

const DEFAULT_WATCH_INTERVAL_MS = 1000;
const STAGE_REASON_LABELS = {
    handler_not_available: "handler not available",
    import_cancelled: "import cancelled",
};

class ImportStageError extends Error {
    constructor(message) {
        super(message);
        this.name = "ImportStageError";
    }
}

function importLabel(importRecord) {
    return importRecord.title ?? importRecord.source_file_name ?? importRecord.source_url;
}

export function formatImportTitle(document) {
    const importRecord = document.import;

    return `Import #${importRecord.id} · ${importRecord.state} · ${importLabel(importRecord)}`;
}

function importHeaderLines(document) {
    const importRecord = document.import;
    const source =
        importRecord.source_url ?? `${importRecord.source_file_name} · ${importRecord.source_byte_size} bytes`;
    const lines = [
        `source: ${source} · ${importRecord.source_sha256}`,
        `root: ${importRecord.root_nanoid} · ${importRecord.root_slug ?? "-"}`,
    ];

    if (importRecord.pause_at_stage) {
        lines.push(`pause requested before: ${importRecord.pause_at_stage}`);
    }

    const partialLimits = formatPartialImportLimits(importRecord);

    if (partialLimits) {
        lines.push(`partial import: ${partialLimits}`);
    }

    if (importRecord.slug_conflict_root_nanoid) {
        lines.push(`slug conflict with root: ${importRecord.slug_conflict_root_nanoid}`);
    }

    if (importRecord.authors_confirmation_required) {
        lines.push("authors to confirm in the web interface");
    }

    if (importRecord.last_error) {
        lines.push(`last error: ${importRecord.last_error}`);
    }

    return lines;
}

function importCostLine(document) {
    const cost = document.cost;

    return `cost: $${Number(cost?.total_usd ?? 0).toFixed(6)}${cost?.has_unknown_amount ? " (some prices missing)" : ""}`;
}

function importWatchHeaderLines(document) {
    return [...importHeaderLines(document), importCostLine(document)];
}

function stageArtifacts(stage) {
    return Array.isArray(stage.result?.artifacts) ? stage.result.artifacts : [];
}

function stageLines(stage) {
    const artifacts = stageArtifacts(stage);
    const details = [];

    if (artifacts.length > 0) details.push(`artifacts: ${artifacts.join(", ")}`);
    if (stage.error) details.push(`error: ${stage.error}`);

    const suffix = details.length > 0 ? ` · ${details.join(" · ")}` : "";

    return `  [${stage.state}] ${stage.stage} (${stage.position})${suffix}`;
}

function stageTaskTitle(stage) {
    return `${stage.stage} (${stage.position})`;
}

function stageTaskOutput(stage) {
    const artifacts = stageArtifacts(stage);

    return artifacts.length > 0 ? [`artifacts: ${artifacts.join(", ")}`] : null;
}

function stageSkipReason(stage) {
    const reason = stage.result?.reason;

    if (!reason) return "skipped";

    return STAGE_REASON_LABELS[reason] ?? String(reason).replaceAll("_", " ");
}

function importStopMessage(document) {
    switch (document.import.state) {
        case "paused":
            return "import paused";
        case "waiting_confirmation":
            return "waiting for confirmation";
        case "failed":
            return "import failed";
        case "succeeded":
            return "import succeeded";
        case "cancelled":
            return "import cancelled";
        default:
            return `import ${document.import.state}`;
    }
}

function stageFailureMessage(stage) {
    return stage.error || `${stage.stage} failed`;
}

function findStage(document, stageName) {
    return document.stages.find((stage) => stage.stage === stageName);
}

function emptyTaskState() {
    return { title: null, outputKey: null };
}

function updateHeaderTask(task, state, document) {
    if (!task) return;

    const title = formatImportTitle(document);
    const output = importWatchHeaderLines(document);
    const outputKey = output.join("\n");

    if (state.title !== title) {
        state.title = title;
        task.title = title;
    }

    if (state.outputKey !== outputKey) {
        state.outputKey = outputKey;
        task.output = output;
    }
}

function updateStageTask(task, state, stage) {
    const title = stageTaskTitle(stage);
    const output = stageTaskOutput(stage);
    const outputKey = output ? output.join("\n") : null;

    if (state.title !== title) {
        state.title = title;
        task.title = title;
    }

    if (state.outputKey !== outputKey) {
        state.outputKey = outputKey;
        task.output = output;
    }
}

export function formatImportDocument(document) {
    const lines = [
        formatImportTitle(document),
        ...importHeaderLines(document),
        "stages:",
        ...document.stages.map((stage) => stageLines(stage)),
        importCostLine(document),
    ];

    return lines.join("\n");
}

export function shouldContinueWatching(document) {
    const state = document.import.state;

    if (state === "pending" || state === "running") {
        return document.has_active_job === true;
    }

    return false;
}

function buildStageTasks(initialDocument, pollIntervalMs) {
    return initialDocument.stages.map((initialStage) => {
        const state = emptyTaskState();

        return {
            title: stageTaskTitle(initialStage),
            rendererOptions: { outputBar: 1, persistentOutput: true },
            task: async (ctx, task) => {
                let stage = findStage(ctx.document, initialStage.stage) ?? initialStage;
                updateStageTask(task, state, stage);

                while (true) {
                    if (stage.state === "succeeded") return;
                    if (stage.state === "skipped") {
                        task.skip(stageSkipReason(stage));
                        return;
                    }
                    if (stage.state === "failed") {
                        throw new ImportStageError(stageFailureMessage(stage));
                    }
                    if (stage.state === "paused") {
                        task.skip("paused");
                        return;
                    }
                    if (!shouldContinueWatching(ctx.document)) {
                        task.skip(importStopMessage(ctx.document));
                        return;
                    }

                    await sleep(pollIntervalMs);
                    await ctx.refresh();
                    stage = findStage(ctx.document, initialStage.stage) ?? initialStage;
                    updateStageTask(task, state, stage);
                }
            },
        };
    });
}

function buildWatchTask(initialDocument, pollIntervalMs) {
    return {
        title: formatImportTitle(initialDocument),
        output: importWatchHeaderLines(initialDocument),
        rendererOptions: { outputBar: 1, persistentOutput: true },
        task: async (ctx, task) => {
            ctx.headerTask = task;
            updateHeaderTask(task, ctx.headerState, ctx.document);

            return task.newListr(buildStageTasks(initialDocument, pollIntervalMs), { concurrent: false });
        },
    };
}

function listrOptions(options) {
    const merged = { exitOnError: true, ...options };
    const renderer = merged.renderer ?? "default";

    if (renderer === "default") {
        merged.rendererOptions = {
            collapseErrors: false,
            collapseSkips: false,
            collapseSubtasks: false,
            suffixSkips: true,
            ...options.rendererOptions,
        };
    }

    return merged;
}

export async function runBetaImportShow({ id, watch = false, url, token, pollIntervalMs = DEFAULT_WATCH_INTERVAL_MS }) {
    const api = createApiClient(resolveApiOptions({ url, token }));

    if (!watch) {
        const document = await api.get(`/api/v1/admin/imports/${id}`);
        console.log(formatImportDocument(document));
        return document;
    }

    return await watchImport({ api, importId: id, pollIntervalMs });
}

export async function watchImport({
    api,
    importId,
    pollIntervalMs = DEFAULT_WATCH_INTERVAL_MS,
    listrOptions: options = {},
}) {
    const initialDocument = await api.get(`/api/v1/admin/imports/${importId}`);
    const ctx = {
        document: initialDocument,
        headerTask: null,
        headerState: emptyTaskState(),
        async refresh() {
            const document = await api.get(`/api/v1/admin/imports/${importId}`);
            ctx.document = document;
            updateHeaderTask(ctx.headerTask, ctx.headerState, document);
        },
    };
    const listr = new Listr([buildWatchTask(initialDocument, pollIntervalMs)], listrOptions(options));

    try {
        await listr.run(ctx);
    } catch (error) {
        if (!(error instanceof ImportStageError) && error?.name !== "ImportStageError") {
            throw error;
        }
    }

    return ctx.document;
}
