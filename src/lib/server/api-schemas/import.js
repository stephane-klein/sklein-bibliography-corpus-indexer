import { array, boolean, maxLength, minLength, object, optional, picklist, pipe, string, trim } from "valibot";
import { IMPORT_STAGES } from "#lib/shared/import-stages.js";

const stage = picklist(IMPORT_STAGES);

export const importYoutubeCreateSchema = object({
    url: pipe(string(), trim(), minLength(1), maxLength(2000)),
    pause_at: optional(stage),
    speaker_attribution: optional(picklist(["text", "none"]), "text"),
});

export const importAuthorsSchema = object({
    authors: pipe(array(pipe(string(), trim(), minLength(1), maxLength(200))), minLength(1), maxLength(50)),
});

export const importPauseSchema = object({
    stage,
});

export const importRerunSchema = object({
    from_stage: optional(stage),
});

export const importCacheClearSchema = object({
    stage: optional(stage),
    all: optional(boolean()),
    llm: optional(boolean()),
    dry_run: optional(boolean()),
});
