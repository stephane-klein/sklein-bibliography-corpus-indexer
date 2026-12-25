import { resolveLlmConfig } from "#lib/server/llm.js";
import { sql } from "#lib/server/pg.js";
import { IMPORT_STAGES, isCacheClearableImportStage, isImportStage } from "#lib/shared/import-stages.js";
import { loadMarkdownFiles } from "./book-files.js";
import { deleteImportObjectKeys, listImportObjectKeys, readImportObjectText } from "./cache.js";
import { buildFileWorkPlan } from "./markdown-clean-stage.js";
import { parseYaml } from "./metadata.js";

const IMPORT_ID = /^[1-9][0-9]*$/;

export function isValidCacheFilePath(value) {
    if (typeof value !== "string" || value.length === 0 || value.length > 1000) {
        return false;
    }

    if (value.startsWith("/") || value.includes("\\") || value.includes("\0")) {
        return false;
    }

    return value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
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

export function planMarkdownCleanFileCacheClear({ stages, file }) {
    if (!isValidCacheFilePath(file)) {
        return { ok: false, reason: "invalid_cache_file" };
    }

    const target = stages.find((row) => row.stage === "markdown_clean");

    if (!target || !hasArtifactPrefix(target)) {
        return { ok: false, reason: "stage_cache_missing" };
    }

    const stageByName = new Map(stages.map((row) => [row.stage, row]));
    const chunksStage = stageByName.get("chunks");
    const embeddingsStage = stageByName.get("embeddings");
    const keys = [
        {
            stage: "markdown_clean",
            key: `${target.artifact_prefix}markdown/${file}`,
        },
        ...(chunksStage && hasArtifactPrefix(chunksStage)
            ? [
                  {
                      stage: "chunks",
                      key: `${chunksStage.artifact_prefix}markdown/${file}.yaml`,
                  },
              ]
            : []),
        ...(embeddingsStage && hasArtifactPrefix(embeddingsStage)
            ? [
                  {
                      stage: "embeddings",
                      key: `${embeddingsStage.artifact_prefix}markdown/${file}.yaml`,
                  },
                  {
                      stage: "embeddings",
                      key: `${embeddingsStage.artifact_prefix}markdown/${file}.embeddings.bin`,
                  },
              ]
            : []),
    ];

    return { ok: true, keys };
}

export function buildMarkdownCleanLlmCachePaths({ files, llmConfig, bookTitle, author, relativePath = null }) {
    const selectedFiles = relativePath === null ? files : files.filter((file) => file.relativePath === relativePath);
    const paths = selectedFiles.flatMap((file) => {
        const plan = buildFileWorkPlan(file, { llmConfig, bookTitle, author });

        return plan.batches.flatMap((batch) =>
            batch.legacyCacheKey.path === batch.cacheKey.path
                ? [batch.cacheKey.path]
                : [batch.cacheKey.path, batch.legacyCacheKey.path],
        );
    });

    return [...new Set(paths)].sort();
}

function markdownCleanBookContext(config) {
    const bookTitle = typeof config?.title === "string" ? config.title : "";
    const authors = Array.isArray(config?.bibliography?.authors) ? config.bibliography.authors : [];

    return { bookTitle, author: authors.join(", ") };
}

function findSucceededStage(stages, stage) {
    const row = stages.find((entry) => entry.stage === stage);

    if (!row || row.state !== "succeeded" || !hasArtifactPrefix(row)) {
        return null;
    }

    return row;
}

async function loadMarkdownCleanInputs(stages) {
    const metadataStage = findSucceededStage(stages, "metadata");
    const markdownStage = findSucceededStage(stages, "markdown");

    if (!metadataStage || !markdownStage) {
        return { ok: false, reason: "stage_cache_missing" };
    }

    const [configText, files] = await Promise.all([
        readImportObjectText(`${metadataStage.artifact_prefix}config.yaml`),
        loadMarkdownFiles(markdownStage.artifact_prefix),
    ]);

    return { ok: true, config: parseYaml(configText), files };
}

async function filterExistingKeys(keys) {
    const unique = [...new Set(keys)];

    if (unique.length === 0) {
        return [];
    }

    const byDirectory = unique.reduce((groups, key) => {
        const directory = key.slice(0, key.lastIndexOf("/") + 1);

        return { ...groups, [directory]: [...(groups[directory] ?? []), key] };
    }, {});
    const existingGroups = await Promise.all(
        Object.entries(byDirectory).map(async ([directory, groupKeys]) => {
            const listed = new Set(await listImportObjectKeys({ prefix: directory }));

            return groupKeys.filter((key) => listed.has(key));
        }),
    );

    return existingGroups.flat().sort();
}

async function loadImportCacheContext(importId) {
    const [importRow] = await sql`
        SELECT i.id::text AS id,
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

    return { ok: true, stages };
}

export async function clearImportCache({
    importId,
    stage = null,
    all = false,
    file = null,
    llm = false,
    dryRun = false,
}) {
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

    const targetFile = file ?? null;

    if (targetFile !== null && (clearAll || stage !== "markdown_clean")) {
        return { ok: false, reason: "file_cache_not_supported" };
    }

    if (targetFile !== null && !isValidCacheFilePath(targetFile)) {
        return { ok: false, reason: "invalid_cache_file" };
    }

    if (llm && !clearAll && stage !== "markdown_clean") {
        return { ok: false, reason: "llm_cache_not_supported" };
    }

    const context = await loadImportCacheContext(importId);

    if (!context.ok) {
        return context;
    }

    const { stages } = context;
    let prefixTargets = [];
    let exactStageKeys = [];

    if (clearAll) {
        prefixTargets = planImportAllCacheClear({ stages }).targets;
    } else if (targetFile === null) {
        const planned = planImportStageCacheClear({ stages, stage });

        if (!planned.ok) {
            return planned;
        }

        prefixTargets = planned.targets;
    } else {
        const planned = planMarkdownCleanFileCacheClear({ stages, file: targetFile });

        if (!planned.ok) {
            return planned;
        }

        exactStageKeys = planned.keys;

        if (!llm) {
            const markdownStage = findSucceededStage(stages, "markdown");

            if (!markdownStage) {
                return { ok: false, reason: "stage_cache_missing" };
            }

            const markdownPrefix = `${markdownStage.artifact_prefix}markdown/`;
            const markdownKeys = await listImportObjectKeys({ prefix: markdownPrefix });

            if (!markdownKeys.includes(`${markdownPrefix}${targetFile}`)) {
                return { ok: false, reason: "stage_file_not_found" };
            }
        }
    }

    let llmPaths = [];

    if (llm && clearAll) {
        const inputs = await loadMarkdownCleanInputs(stages);

        if (inputs.ok) {
            const { bookTitle, author } = markdownCleanBookContext(inputs.config);

            llmPaths = buildMarkdownCleanLlmCachePaths({
                files: inputs.files,
                llmConfig: resolveLlmConfig(),
                bookTitle,
                author,
                relativePath: null,
            });
        }
    } else if (llm) {
        const inputs = await loadMarkdownCleanInputs(stages);

        if (!inputs.ok) {
            return inputs;
        }

        if (targetFile !== null && !inputs.files.some((entry) => entry.relativePath === targetFile)) {
            return { ok: false, reason: "stage_file_not_found" };
        }

        const { bookTitle, author } = markdownCleanBookContext(inputs.config);

        llmPaths = buildMarkdownCleanLlmCachePaths({
            files: inputs.files,
            llmConfig: resolveLlmConfig(),
            bookTitle,
            author,
            relativePath: targetFile,
        });
    }

    const prefixKeyGroups = await Promise.all(
        prefixTargets.map(async (target) => ({
            stage: target.stage,
            keys: await listImportObjectKeys({ prefix: target.prefix }),
        })),
    );
    const prefixKeys = prefixKeyGroups.flatMap((group) => group.keys);
    const matchedExactStageKeys = await filterExistingKeys(exactStageKeys.map((entry) => entry.key));
    const matchedLlmKeys = await filterExistingKeys(llmPaths);
    const stageKeys = [...new Set([...prefixKeys, ...matchedExactStageKeys])];
    const allKeys = [...new Set([...stageKeys, ...matchedLlmKeys])].sort();

    if (!dryRun) {
        await deleteImportObjectKeys(allKeys);
    }

    const clearedStages =
        targetFile === null
            ? prefixTargets.map((target) => target.stage)
            : [...new Set(exactStageKeys.map((entry) => entry.stage))];

    return {
        ok: true,
        import_id: String(importId),
        stage: clearAll ? null : stage,
        all: clearAll,
        file: targetFile,
        llm: llm === true,
        dry_run: dryRun === true,
        stages: clearedStages,
        matched_stage_objects: stageKeys.length,
        deleted_stage_objects: dryRun ? 0 : stageKeys.length,
        matched_llm_entries: matchedLlmKeys.length,
        deleted_llm_entries: dryRun ? 0 : matchedLlmKeys.length,
        matched_objects: allKeys.length,
        deleted_objects: dryRun ? 0 : allKeys.length,
    };
}
