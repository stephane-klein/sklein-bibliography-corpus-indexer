import { object, optional, picklist } from "valibot";
import { IMPORT_STAGES } from "#lib/shared/import-stages.js";

const stage = picklist(IMPORT_STAGES);

export const importPauseSchema = object({
    stage,
});

export const importRerunSchema = object({
    from_stage: optional(stage),
});
