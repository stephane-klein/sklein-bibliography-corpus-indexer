export const IMPORT_STAGES = ["metadata", "toc_review", "markdown", "markdown_clean", "chunks", "embeddings", "index"];

export const CACHE_CLEARABLE_IMPORT_STAGES = IMPORT_STAGES.filter((stage) => stage !== "index");

export const IMPORT_STATES = [
    "pending",
    "running",
    "waiting_confirmation",
    "paused",
    "succeeded",
    "failed",
    "cancelled",
];
