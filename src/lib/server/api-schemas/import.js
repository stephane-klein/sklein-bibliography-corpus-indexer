import { boolean, object, optional, picklist, string } from "valibot";
import { IMPORT_STAGES } from "#lib/shared/import-stages.js";

const stage = picklist(IMPORT_STAGES);

export const importPauseSchema = object({
    stage,
});

export const importRerunSchema = object({
    from_stage: optional(stage),
});

export const importCacheClearSchema = object({
    stage: optional(stage),
    all: optional(boolean()),
    file: optional(string()),
    llm: optional(boolean()),
    dry_run: optional(boolean()),
});
