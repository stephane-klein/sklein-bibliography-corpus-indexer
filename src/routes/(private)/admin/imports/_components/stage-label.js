import { m } from "#lib/paraglide/messages.js";

const STAGE_KEYS = {
    metadata: "admin_import_stage_metadata",
    markdown: "admin_import_stage_markdown",
    chunks: "admin_import_stage_chunks",
    embeddings: "admin_import_stage_embeddings",
    index: "admin_import_stage_index",
};

export const stageLabel = (stage) => m[STAGE_KEYS[stage] ?? "admin_import_stage_metadata"]();
