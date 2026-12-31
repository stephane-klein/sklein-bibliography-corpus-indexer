import { sql } from "#lib/server/pg.js";
import { IMPORT_STAGES, isCacheClearableImportStage, isImportStage } from "#lib/shared/import-stages.js";
import { deleteImportObjectKeys, listImportObjectKeys } from "./cache.js";

const IMPORT_ID = /^[1-9][0-9]*$/;

function llmCachePrefix(sourceSha256) {
    return `cache/${sourceSha256.slice("sha256:".length)}/llm/`;
}

function stagePosition(row) {
    if (Number.isInteger(row.position)) {
        return row.position;
    }

    return IMPORT_STAGES.indexOf(row.stage) + 1;
}

function hasArtifactPrefix(row) {
    return typeof row.artifact_prefix === "string" && row.artifact_prefix !== "";
}

export function planImportStageCacheClear({ stages, stage }) {
    if (!isCacheClearableImportStage(stage)) {
        return { ok: false, reason: "stage_cache_not_supported" };
    }

    const target = stages.find((row) => row.stage === stage);

    if (!target) {
        return { ok: false, reason: "unknown_stage" };
    }

    if (!hasArtifactPrefix(target)) {
        return { ok: false, reason: "stage_cache_missing" };
    }

    const targetPosition = stagePosition(target);
    const targets = stages
        .filter(
            (row) =>
                isCacheClearableImportStage(row.stage) &&
                stagePosition(row) >= targetPosition &&
                hasArtifactPrefix(row),
        )
        .sort((left, right) => stagePosition(left) - stagePosition(right))
        .map((row) => ({
            stage: row.stage,
            prefix: row.stage === "embeddings" ? `${row.artifact_prefix}markdown/` : row.artifact_prefix,
        }));

    return { ok: true, targets };
}

export function planImportAllCacheClear({ stages }) {
    const targets = stages
        .filter((row) => isImportStage(row.stage) && hasArtifactPrefix(row))
        .sort((left, right) => stagePosition(left) - stagePosition(right))
        .map((row) => ({
            stage: row.stage,
            prefix: row.artifact_prefix,
        }));

    return { ok: true, targets };
}

async function loadImportCacheContext(importId) {
    const [importRow] = await sql`
        SELECT i.id::text AS id,
               i.source_sha256,
               EXISTS (
                   SELECT 1
                     FROM jobs j
                    WHERE j.state IN ('pending', 'running')
                      AND j.payload->>'importId' = i.id::text
               ) AS has_active_job
          FROM imports i
         WHERE i.id = ${importId}::bigint
    `;

    if (!importRow) {
        return { ok: false, reason: "import_not_found" };
    }

    if (importRow.has_active_job) {
        return { ok: false, reason: "import_has_active_job" };
    }

    const stages = await sql`
        SELECT stage,
               position,
               state,
               cache_key,
               artifact_prefix
          FROM import_stages
         WHERE import_id = ${importId}::bigint
         ORDER BY position
    `;

    return { ok: true, sourceSha256: importRow.source_sha256, stages };
}

export async function clearImportCache({
    importId,
    stage = null,
    all = false,
    llm = false,
    dryRun = false,
    loadContext = loadImportCacheContext,
    listKeys = listImportObjectKeys,
    deleteKeys = deleteImportObjectKeys,
} = {}) {
    if (!IMPORT_ID.test(String(importId ?? ""))) {
        return { ok: false, reason: "import_not_found" };
    }

    const clearAll = all === true;
    const hasStage = typeof stage === "string" && stage.length > 0;

    if (clearAll === hasStage) {
        return { ok: false, reason: "invalid_cache_scope" };
    }

    if (!clearAll && !isImportStage(stage)) {
        return { ok: false, reason: "unknown_stage" };
    }

    const context = await loadContext(importId);

    if (!context.ok) {
        return context;
    }

    const { stages } = context;
    const planned = clearAll ? planImportAllCacheClear({ stages }) : planImportStageCacheClear({ stages, stage });

    if (!planned.ok) {
        return planned;
    }

    const prefixTargets = planned.targets;
    const prefixKeyGroups = await Promise.all(
        prefixTargets.map(async (target) => ({
            stage: target.stage,
            keys: await listKeys({ prefix: target.prefix }),
        })),
    );
    const stageKeys = [...new Set(prefixKeyGroups.flatMap((group) => group.keys))];
    const matchedLlmKeys = llm ? (await listKeys({ prefix: llmCachePrefix(context.sourceSha256) })).sort() : [];
    const allKeys = [...new Set([...stageKeys, ...matchedLlmKeys])].sort();

    if (!dryRun) {
        await deleteKeys(allKeys);
    }

    return {
        ok: true,
        import_id: String(importId),
        stage: clearAll ? null : stage,
        all: clearAll,
        llm: llm === true,
        dry_run: dryRun === true,
        stages: prefixTargets.map((target) => target.stage),
        matched_stage_objects: stageKeys.length,
        deleted_stage_objects: dryRun ? 0 : stageKeys.length,
        matched_llm_entries: matchedLlmKeys.length,
        deleted_llm_entries: dryRun ? 0 : matchedLlmKeys.length,
        matched_objects: allKeys.length,
        deleted_objects: dryRun ? 0 : allKeys.length,
    };
}
