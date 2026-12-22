import { setTimeout as sleep } from "node:timers/promises";
import { createApiClient, resolveApiOptions } from "./api-client.js";

const DEFAULT_WATCH_INTERVAL_MS = 1000;

function stageLines(stage) {
    const artifacts = Array.isArray(stage.result?.artifacts) ? stage.result.artifacts : [];
    const details = [];

    if (artifacts.length > 0) details.push(`artifacts: ${artifacts.join(", ")}`);
    if (stage.error) details.push(`error: ${stage.error}`);

    const suffix = details.length > 0 ? ` · ${details.join(" · ")}` : "";

    return `  [${stage.state}] ${stage.stage} (${stage.position})${suffix}`;
}

export function formatImportDocument(document) {
    const importRecord = document.import;
    const label = importRecord.title ?? importRecord.source_file_name;
    const lines = [
        `Import #${importRecord.id} · ${importRecord.state} · ${label}`,
        `source: ${importRecord.source_file_name} · ${importRecord.source_byte_size} bytes · ${importRecord.source_sha256}`,
        `root: ${importRecord.root_nanoid} · ${importRecord.root_slug ?? "-"}`,
    ];

    if (importRecord.pause_at_stage) {
        lines.push(`pause requested before: ${importRecord.pause_at_stage}`);
    }

    if (importRecord.slug_conflict_root_nanoid) {
        lines.push(`slug conflict with root: ${importRecord.slug_conflict_root_nanoid}`);
    }

    if (importRecord.last_error) {
        lines.push(`last error: ${importRecord.last_error}`);
    }

    lines.push("stages:");

    for (const stage of document.stages) {
        lines.push(stageLines(stage));
    }

    const cost = document.cost;
    lines.push(
        `cost: $${Number(cost?.total_usd ?? 0).toFixed(6)}${cost?.has_unknown_amount ? " (some prices missing)" : ""}`,
    );

    return lines.join("\n");
}

export function shouldContinueWatching(document) {
    const state = document.import.state;

    if (state === "pending" || state === "running") {
        return document.has_active_job === true;
    }

    return false;
}

export async function runBetaImportShow({ id, watch = false, url, token, pollIntervalMs = DEFAULT_WATCH_INTERVAL_MS }) {
    const api = createApiClient(resolveApiOptions({ url, token }));
    let document = await api.get(`/api/v1/admin/imports/${id}`);

    console.log(formatImportDocument(document));

    if (!watch) return document;

    while (shouldContinueWatching(document)) {
        await sleep(pollIntervalMs);
        document = await api.get(`/api/v1/admin/imports/${id}`);
        console.log(formatImportDocument(document));
    }

    return document;
}

export async function watchImport({ api, importId, pollIntervalMs = DEFAULT_WATCH_INTERVAL_MS }) {
    let document = await api.get(`/api/v1/admin/imports/${importId}`);

    console.log(formatImportDocument(document));

    while (shouldContinueWatching(document)) {
        await sleep(pollIntervalMs);
        document = await api.get(`/api/v1/admin/imports/${importId}`);
        console.log(formatImportDocument(document));
    }

    return document;
}
