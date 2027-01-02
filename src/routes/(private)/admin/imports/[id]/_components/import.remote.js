import * as v from "valibot";
import { redirect } from "@sveltejs/kit";
import { form, getRequestEvent, query } from "$app/server";

import { sql } from "#lib/server/pg.js";
import { requireAdminSession } from "#lib/server/imports/remote-session.js";
import {
    runCancelImport,
    runConfirmImportAuthors,
    runConfirmImportSlug,
    runPauseImportBeforeStage,
    runPauseImportNow,
    runRemoveImportTestLimits,
    runRerunImportFromStage,
    runResumeImportStage,
} from "#lib/server/imports/actions.js";
import { clearImportCache } from "#lib/server/imports/cache-clear.js";
import { deleteImportedBook } from "#lib/server/imports/delete-book.js";
import { handledImportStages } from "#lib/server/imports/stage-runner.js";
import { IMPORT_POLL_INTERVAL_MS } from "#lib/shared/import-poll.js";
import { IMPORT_STAGES } from "#lib/shared/import-stages.js";

const importIdSchema = v.pipe(v.string(), v.regex(/^[1-9][0-9]*$/, "Import id must be a positive integer"));
const stageSchema = v.picklist(IMPORT_STAGES);
const importIdFormSchema = v.object({ id: importIdSchema });
// The form has one author on each line.
const authorsFormSchema = v.object({
    id: importIdSchema,
    authors: v.pipe(
        v.string(),
        v.maxLength(5000),
        v.transform((text) =>
            text
                .split("\n")
                .map((author) => author.trim())
                .filter((author) => author !== ""),
        ),
    ),
});
const pauseFormSchema = v.object({ id: importIdSchema, stage: stageSchema });
const rerunFormSchema = v.object({ id: importIdSchema, from_stage: v.optional(stageSchema) });
const cacheClearFormSchema = v.object({
    id: importIdSchema,
    stage: stageSchema,
    llm: v.optional(v.boolean()),
});
const cacheClearAllFormSchema = v.object({
    id: importIdSchema,
    llm: v.optional(v.boolean()),
});
const deleteFormSchema = v.object({
    nanoid: v.pipe(v.string(), v.regex(/^[0-9a-z]{10}$/, "Book nanoid must be 10 lowercase base36 characters")),
});

function sleep(ms, signal) {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener(
            "abort",
            () => {
                clearTimeout(timer);
                resolve();
            },
            { once: true },
        );
    });
}

export const getImport = query.live(importIdSchema, async function* (importId) {
    requireAdminSession();

    const { request } = getRequestEvent();
    let loaded = false;
    let signature = null;

    while (!request.signal.aborted) {
        const [signatureRow] = await sql.unsafe(
            `SELECT get_import_page_signature(
                _import_id => $1::bigint
            ) AS signature`,
            [importId],
        );
        const nextSignature = signatureRow.signature;

        if (!loaded || nextSignature !== signature) {
            const [row] = await sql.unsafe(
                `SELECT get_import_page_data(
                    _import_id => $1::bigint
                ) AS data`,
                [importId],
            );

            loaded = true;
            signature = nextSignature;
            yield row.data;
        }

        await sleep(IMPORT_POLL_INTERVAL_MS, request.signal);
    }
});

function failure(data) {
    return { ok: false, reason: data?.reason ?? "unknown" };
}

export const confirmImport = form(importIdFormSchema, async ({ id }) => {
    requireAdminSession();

    const data = await runConfirmImportSlug({ importId: id, handledStages: handledImportStages() });

    if (!data?.ok) return failure(data);

    void getImport(id).reconnect();
    return { ok: true, action: "confirm", state: data.state, next_stage: data.next_stage ?? null };
});

export const confirmImportAuthors = form(authorsFormSchema, async ({ id, authors }) => {
    requireAdminSession();

    const data = await runConfirmImportAuthors({ importId: id, authors, handledStages: handledImportStages() });

    if (!data?.ok) return failure(data);

    void getImport(id).reconnect();
    return { ok: true, action: "confirm-authors", state: data.state };
});

export const pauseImport = form(pauseFormSchema, async ({ id, stage }) => {
    requireAdminSession();

    const data = await runPauseImportBeforeStage({ importId: id, stage });

    if (!data?.ok) return failure(data);

    void getImport(id).reconnect();
    return { ok: true, action: "pause", state: data.state, stage: data.pause_at_stage ?? stage };
});

export const pauseNowImport = form(importIdFormSchema, async ({ id }) => {
    requireAdminSession();

    const data = await runPauseImportNow({ importId: id });

    if (!data?.ok) return failure(data);

    void getImport(id).reconnect();
    return {
        ok: true,
        action: "pause-now",
        state: data.state,
        pause_now_requested: data.pause_now_requested === true,
        requested_at: data.requested_at ?? null,
    };
});

export const cancelImport = form(importIdFormSchema, async ({ id }) => {
    requireAdminSession();

    const data = await runCancelImport({ importId: id });

    if (!data?.ok) return failure(data);

    void getImport(id).reconnect();
    return { ok: true, action: "cancel", state: data.state };
});

export const resumeImport = form(importIdFormSchema, async ({ id }) => {
    requireAdminSession();

    const data = await runResumeImportStage({ importId: id, handledStages: handledImportStages() });

    if (!data?.ok) return failure(data);

    void getImport(id).reconnect();
    return { ok: true, action: "resume", state: data.state };
});

export const rerunImport = form(rerunFormSchema, async ({ id, from_stage }) => {
    requireAdminSession();

    const fromStage = from_stage ?? "metadata";
    const data = await runRerunImportFromStage({
        importId: id,
        fromStage,
        handledStages: handledImportStages(),
    });

    if (!data?.ok) return failure(data);

    void getImport(id).reconnect();
    return { ok: true, action: "rerun", state: data.state, from_stage: fromStage };
});

export const completePartialImport = form(importIdFormSchema, async ({ id }) => {
    requireAdminSession();

    const data = await runRemoveImportTestLimits({ importId: id, handledStages: handledImportStages() });

    if (!data?.ok) return failure(data);

    void getImport(id).reconnect();
    return { ok: true, action: "complete-partial", state: data.state, from_stage: data.from_stage };
});

export const clearImportCacheAndRerun = form(cacheClearFormSchema, async ({ id, stage, llm }) => {
    requireAdminSession();

    const cleared = await clearImportCache({
        importId: id,
        stage,
        llm: llm === true,
    });

    if (!cleared.ok) return failure(cleared);

    const data = await runRerunImportFromStage({
        importId: id,
        fromStage: stage,
        handledStages: handledImportStages(),
    });

    if (!data?.ok) return failure(data);

    void getImport(id).reconnect();
    return {
        ok: true,
        action: "clear-cache-and-rerun",
        state: data.state,
        from_stage: stage,
        llm: llm === true,
        deleted_objects: cleared.deleted_objects,
        deleted_llm_entries: cleared.deleted_llm_entries,
    };
});

export const clearAllImportCache = form(cacheClearAllFormSchema, async ({ id, llm }) => {
    requireAdminSession();

    const cleared = await clearImportCache({
        importId: id,
        all: true,
        llm: llm === true,
    });

    if (!cleared.ok) return failure(cleared);

    return {
        ok: true,
        action: "clear-all-cache",
        llm: llm === true,
        stages: cleared.stages,
        deleted_objects: cleared.deleted_objects,
        deleted_llm_entries: cleared.deleted_llm_entries,
    };
});

export const deleteBookForm = form(deleteFormSchema, async ({ nanoid }) => {
    requireAdminSession();

    const result = await deleteImportedBook(nanoid);

    if (!result.ok) {
        return { ok: false, reason: result.reason };
    }

    redirect(303, "/admin/imports/");
});
