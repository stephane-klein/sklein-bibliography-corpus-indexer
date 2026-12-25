export const IMPORT_STAGES = ["metadata", "toc_review", "markdown", "markdown_clean", "chunks", "embeddings", "index"];

export const CACHE_CLEARABLE_IMPORT_STAGES = IMPORT_STAGES.filter((stage) => stage !== "index");

export function isImportStage(value) {
    return typeof value === "string" && IMPORT_STAGES.includes(value);
}

export function isCacheClearableImportStage(value) {
    return typeof value === "string" && CACHE_CLEARABLE_IMPORT_STAGES.includes(value);
}

export function nextImportStage(stage) {
    const index = IMPORT_STAGES.indexOf(stage);

    return index >= 0 && index + 1 < IMPORT_STAGES.length ? IMPORT_STAGES[index + 1] : null;
}
