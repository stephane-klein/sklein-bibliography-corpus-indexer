<script>
    import { tick } from "svelte";
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { stageLabel } from "../../_components/stage-label.js";
    import { formatTimecode } from "#lib/shared/video-timecode.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatUsd } from "#lib/shared/format-usd.js";
    import { elapsedSeconds, formatElapsedDuration } from "#lib/shared/format-duration.js";
    import { importActionErrorKey } from "#lib/shared/import-action-errors.js";
    import { importArtifactPreviewUrl, importArtifactUrl } from "#lib/shared/import-artifacts.js";
    import { importSourceLabel, importTitle } from "#lib/shared/import-source-label.js";
    import { IMPORT_POLL_INTERVAL_SECONDS } from "#lib/shared/import-poll.js";
    import { isCacheClearableImportStage } from "#lib/shared/import-stages.js";
    import {
        cancelImport,
        clearAllImportCache,
        clearImportCacheAndRerun,
        completePartialImport,
        confirmImport,
        confirmImportAuthors,
        deleteBookForm,
        pauseImport,
        pauseNowImport,
        rerunImport,
        resumeImport,
    } from "./import.remote.js";

    let { document, connected, onreconnect } = $props();

    const importRecord = $derived(document.import);
    const pauseableStages = $derived(document.stages.filter((stage) => stage.state === "pending"));
    const rerunStages = $derived(document.stages);
    const activeJob = $derived(document.has_active_job || importRecord.state === "running");
    const hasAnyStageCache = $derived(document.stages.some((stage) => Boolean(stage.artifact_prefix)));
    const metadataResult = $derived(document.stages.find((stage) => stage.stage === "metadata")?.result ?? {});
    const canEditAuthors = $derived(
        Boolean(importRecord.source_url) && !activeJob && Array.isArray(metadataResult.authors),
    );
    const currentAuthors = $derived(importRecord.confirmed_authors ?? metadataResult.authors ?? []);
    const isWaitingForSlug = $derived(
        importRecord.state === "waiting_confirmation" &&
            Boolean(importRecord.slug_conflict_root_nanoid) &&
            !importRecord.slug_confirmed_at,
    );
    let confirmingClearAllCache = $state(false);
    let confirmingDelete = $state(false);
    let deleteTriggerButton = $state(null);
    let deleteConfirmButton = $state(null);
    let confirmingCancel = $state(false);
    let cancelTriggerButton = $state(null);
    let cancelConfirmButton = $state(null);
    let confirmingCacheClear = $state(null);
    let confirmingComplete = $state(false);
    let completeTriggerButton = $state(null);
    let completeConfirmButton = $state(null);
    const locale = $derived(getLocale());
    const dateTimeFormatter = $derived(new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }));
    const integerFormatter = $derived(new Intl.NumberFormat(locale));

    const STATE_KEYS = {
        pending: "admin_imports_state_pending",
        running: "admin_imports_state_running",
        waiting_confirmation: "admin_imports_state_waiting_confirmation",
        paused: "admin_imports_state_paused",
        succeeded: "admin_imports_state_succeeded",
        failed: "admin_imports_state_failed",
        cancelled: "admin_imports_state_cancelled",
        skipped: "admin_imports_state_skipped",
    };

    const PROGRESS_KEYS = {
        video: "admin_import_progress_video",
        authors: "admin_import_progress_authors",
        transcript: "admin_import_progress_transcript",
        speakers: "admin_import_progress_speakers",
        first_pages: "admin_import_progress_first_pages",
        preparation: "admin_import_progress_preparation",
        pages: "admin_import_progress_pages",
        roles: "admin_import_progress_roles",
        callout_titles: "admin_import_progress_callout_titles",
        assembly: "admin_import_progress_assembly",
        files: "admin_import_progress_files",
    };

    const SPEAKER_KEYS = {
        text: "admin_import_video_speakers_text",
        none: "admin_import_video_speakers_none",
        single: "admin_import_video_speakers_single",
        failed: "admin_import_video_speakers_failed",
    };

    function stateLabel(state) {
        return m[STATE_KEYS[state] ?? "admin_imports_state_pending"]();
    }

    function stateClass(state) {
        if (state === "succeeded") return "bg-green-100 text-green-800";
        if (state === "failed") return "bg-red-100 text-red-800";
        if (state === "running") return "bg-blue-100 text-blue-800";
        if (state === "paused" || state === "waiting_confirmation") return "bg-amber-100 text-amber-800";
        return "bg-gray-100 text-gray-700";
    }

    function formatDateTime(value) {
        if (!value) return "—";

        const date = new Date(value);

        return Number.isNaN(date.getTime()) ? "—" : dateTimeFormatter.format(date);
    }

    function durationText(startValue, endValue = null) {
        const seconds = elapsedSeconds(startValue, endValue);

        return seconds === null ? "—" : formatElapsedDuration(seconds);
    }

    function importDurationText() {
        return durationText(importRecord.requested_at, importRecord.finished_at ?? null);
    }

    function importDurationInProgress() {
        return importRecord.state === "running" && !importRecord.finished_at;
    }

    function partialLimitsText() {
        const parts = [];

        if (importRecord.max_documents != null) {
            parts.push(m.admin_import_partial_max_documents({ count: importRecord.max_documents }));
        }

        if (importRecord.max_chunks_per_document != null) {
            parts.push(m.admin_import_partial_max_chunks({ count: importRecord.max_chunks_per_document }));
        }

        return parts.join(" · ");
    }

    function isPartialImport() {
        return importRecord.max_documents != null || importRecord.max_chunks_per_document != null;
    }

    function stageDurationText(stage) {
        if (!stage.started_at) return "—";
        if (stage.finished_at) return durationText(stage.started_at, stage.finished_at);
        if (stage.state === "running") return durationText(stage.started_at, null);

        return "—";
    }

    function stageDurationInProgress(stage) {
        return stage.state === "running" && Boolean(stage.started_at) && !stage.finished_at;
    }

    function taskDurationText(task) {
        if (!task.started_at) return null;
        if (task.finished_at) return durationText(task.started_at, task.finished_at);
        if (task.state === "running") return durationText(task.started_at, null);

        return null;
    }

    function artifactHref(stage, artifact) {
        return importArtifactUrl({ importId: document.import.id, stage, artifact });
    }

    function artifactPreviewHref(stage, artifact) {
        return importArtifactPreviewUrl({ importId: document.import.id, stage, artifact });
    }

    function stageArtifacts(stage) {
        if (!document.has_book && stage.stage === "index") return [];
        return Array.isArray(stage.result?.artifacts) ? stage.result.artifacts : [];
    }

    function hasResultDetails(stage) {
        return stage.result && typeof stage.result === "object" && Object.keys(stage.result).length > 0;
    }

    function pageTitle() {
        if (!importRecord) return m.admin_imports_title();
        return importTitle(importRecord);
    }

    function actionErrorMessage(reason) {
        return m[importActionErrorKey(reason)]();
    }

    async function askDeleteConfirm() {
        confirmingDelete = true;
        await tick();
        deleteConfirmButton?.focus();
    }

    async function cancelDeleteConfirm() {
        confirmingDelete = false;
        await tick();
        deleteTriggerButton?.focus();
    }

    function canCancelImport() {
        return ["pending", "running", "paused", "waiting_confirmation"].includes(importRecord.state);
    }

    async function askCancelConfirm() {
        confirmingCancel = true;
        await tick();
        cancelConfirmButton?.focus();
    }

    async function cancelCancelConfirm() {
        confirmingCancel = false;
        await tick();
        cancelTriggerButton?.focus();
    }

    async function askCompleteConfirm() {
        confirmingComplete = true;
        await tick();
        completeConfirmButton?.focus();
    }

    async function cancelCompleteConfirm() {
        confirmingComplete = false;
        await tick();
        completeTriggerButton?.focus();
    }

    function askCacheClear(stage) {
        confirmingCacheClear = stage;
    }

    function cancelCacheClear() {
        confirmingCacheClear = null;
    }

    function askClearAllCache() {
        confirmingClearAllCache = true;
    }

    function cancelClearAllCache() {
        confirmingClearAllCache = false;
    }

    $effect(() => {
        if (clearImportCacheAndRerun.result) {
            confirmingCacheClear = null;
        }
    });

    $effect(() => {
        if (clearAllImportCache.result) {
            confirmingClearAllCache = false;
        }
    });
</script>

{#snippet stageProgress(progress, isRunning)}
    {const label = $derived(PROGRESS_KEYS[progress.step] ? m[PROGRESS_KEYS[progress.step]]() : progress.step)}
    {const percent = $derived(progress.total > 0 ? Math.round((100 * progress.done) / progress.total) : null)}
    <div class="mt-2 text-xs text-gray-800">
        <p class="flex flex-wrap items-baseline justify-between gap-x-3">
            <span>
                {#if !isRunning}{m.admin_import_progress_stopped()}{/if}
                {label}
            </span>
            {#if percent !== null}
                <span class="tabular-nums">
                    {m.admin_import_progress_count({
                        done: integerFormatter.format(progress.done),
                        total: integerFormatter.format(progress.total),
                    })} · {percent} %
                </span>
            {/if}
        </p>
        {#if percent !== null}
            <div
                class="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-200"
                role="progressbar"
                aria-label={m.admin_import_progress_title()}
                aria-valuemin="0"
                aria-valuemax="100"
                aria-valuenow={percent}
            >
                <div
                    class="h-full rounded-full {isRunning ? 'bg-blue-600' : 'bg-gray-500'}"
                    style:width="{percent}%"
                ></div>
            </div>
        {/if}
        {#if progress.step === "pages"}
            <p class="mt-1 text-[11px] tabular-nums text-gray-600">
                {m.admin_import_progress_cached({ count: progress.cached })} ·
                {m.admin_import_progress_flagged({ count: progress.flagged })} ·
                {m.admin_import_progress_cost({ cost: formatUsd(progress.cost_usd) })}
            </p>
        {/if}
    </div>
{/snippet}

{#snippet taskTree(tasks)}
    <ul class="ml-3 mt-1 flex list-none flex-col gap-1 border-l border-gray-200 pl-3">
        {#each tasks as task (task.id)}
            {const taskDuration = $derived(taskDurationText(task))}
            <li>
                <div class="flex flex-wrap items-baseline gap-2">
                    <span
                        class="inline-flex rounded-full px-1.5 py-0.5 text-[11px] font-semibold {stateClass(
                            task.state,
                        )}"
                    >
                        {stateLabel(task.state)}
                    </span>
                    <span class="text-xs text-gray-800">{task.title}</span>
                    {#if taskDuration !== null}
                        <span class="ml-auto whitespace-nowrap text-[11px] tabular-nums text-gray-500">
                            {taskDuration}
                        </span>
                    {/if}
                </div>
                {#if task.error}
                    <div
                        class="mt-1 rounded-sm border border-red-200 bg-red-50 px-2 py-1.5"
                        role="alert"
                    >
                        <p class="text-[11px] font-semibold text-red-800">{m.admin_import_task_error()}</p>
                        <pre class="mt-0.5 whitespace-pre-wrap break-words text-[11px] text-red-800">{task.error}</pre>
                    </div>
                {/if}
                {#if task.children?.length}
                    {@render taskTree(task.children)}
                {/if}
            </li>
        {/each}
    </ul>
{/snippet}

{#snippet actionFeedback(result, successText)}
    {#if result}
        {#if result.ok}
            <p
                class="mt-1 text-xs text-green-700"
                role="status"
            >
                {successText}
            </p>
        {:else}
            <p
                class="mt-1 text-xs text-red-700"
                role="alert"
            >
                {actionErrorMessage(result.reason)}
            </p>
        {/if}
    {/if}
{/snippet}

<svelte:head>
    <title>{pageTitle()} — {m.app_name()}</title>
</svelte:head>

<div class="flex flex-wrap items-start justify-between gap-3">
    <div class="min-w-0">
        <h1 class="text-xl font-bold break-words">
            {importTitle(importRecord)}
        </h1>
        <p class="mt-1 text-sm break-words text-gray-600">{importRecord.source_file_name ?? importRecord.source_url}</p>
        {#if isPartialImport()}
            <div class="mt-1 flex flex-wrap items-center gap-2">
                <p class="text-xs font-semibold text-amber-800">{partialLimitsText()}</p>
                {#if !confirmingComplete}
                    <button
                        bind:this={completeTriggerButton}
                        class="cursor-pointer rounded-sm border border-gray-300 bg-white px-2.5 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
                        type="button"
                        disabled={activeJob}
                        onclick={askCompleteConfirm}
                    >
                        {m.admin_import_complete_action()}
                    </button>
                {/if}
            </div>
            {#if confirmingComplete}
                <div
                    class="mt-2 max-w-xl rounded-sm border border-amber-200 bg-amber-50 px-3 py-2.5"
                    role="alertdialog"
                    aria-labelledby="complete-import-confirm-title"
                    aria-describedby="complete-import-confirm-hint"
                >
                    <p
                        id="complete-import-confirm-title"
                        class="text-xs font-semibold text-amber-900"
                    >
                        {m.admin_import_complete_confirm()}
                    </p>
                    <p
                        id="complete-import-confirm-hint"
                        class="mt-1 text-xs text-amber-800"
                    >
                        {m.admin_import_complete_hint()}
                    </p>
                    <form
                        {...completePartialImport}
                        class="mt-2 flex flex-wrap items-center gap-2"
                    >
                        <input {...completePartialImport.fields.id.as("hidden", importRecord.id)} />
                        <button
                            bind:this={completeConfirmButton}
                            class="cursor-pointer rounded-sm bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                            type="submit"
                            disabled={activeJob || completePartialImport.pending > 0}
                        >
                            {completePartialImport.pending > 0
                                ? m.admin_import_action_pending()
                                : m.admin_import_complete_action()}
                        </button>
                        <button
                            class="cursor-pointer rounded-sm border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                            type="button"
                            onclick={cancelCompleteConfirm}
                        >
                            {m.admin_import_action_cancel()}
                        </button>
                    </form>
                </div>
            {/if}
        {/if}
        {@render actionFeedback(
            completePartialImport.result,
            completePartialImport.result?.ok
                ? m.admin_import_complete_success({ stage: stageLabel(completePartialImport.result.from_stage) })
                : "",
        )}
    </div>
    <div class="flex flex-wrap items-center gap-2">
        <span class="inline-flex rounded-full px-2 py-0.5 text-xs font-semibold {stateClass(importRecord.state)}">
            {stateLabel(importRecord.state)}
        </span>
        {#if isPartialImport()}
            <span class="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                {m.admin_import_partial_badge()}
            </span>
        {/if}
        {#if importRecord.root_deleted_at && !document.has_book}
            <span class="inline-flex rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-700">
                {m.admin_imports_deleted()}
            </span>
        {/if}
        <span
            class="inline-flex items-center gap-1.5 text-xs text-gray-500"
            role="status"
        >
            <span
                class={connected ? "h-1.5 w-1.5 rounded-full bg-green-500" : "h-1.5 w-1.5 rounded-full bg-amber-500"}
                aria-hidden="true"
            ></span>
            {connected
                ? m.admin_import_live_connected({ seconds: IMPORT_POLL_INTERVAL_SECONDS })
                : m.admin_import_live_disconnected()}
        </span>
        {#if !connected}
            <button
                class="cursor-pointer rounded-sm border border-gray-300 bg-white px-2 py-0.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                type="button"
                onclick={() => onreconnect()}
            >
                {m.admin_import_live_reconnect()}
            </button>
        {/if}
    </div>
</div>

<dl class="mt-4 grid gap-3 rounded-sm border border-gray-200 bg-white px-4 py-3 sm:grid-cols-2 lg:grid-cols-3">
    <div class="min-w-0">
        <dt class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
            {importRecord.source_url ? m.admin_import_source_video_label() : m.admin_import_source_label()}
        </dt>
        <dd class="mt-0.5 break-words text-xs text-gray-800">
            {#if importRecord.source_url}
                <a
                    class="text-blue-700 no-underline hover:underline"
                    href={importRecord.source_url}
                    rel="external noreferrer"
                    target="_blank"
                >
                    {importRecord.source_url}
                </a>
            {:else}
                {importSourceLabel(importRecord)}
            {/if}
        </dd>
    </div>
    <div class="min-w-0">
        <dt class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
            {m.admin_import_source_hash_label()}
        </dt>
        <dd class="mt-0.5 break-all font-mono text-[11px] text-gray-800">{importRecord.source_sha256}</dd>
    </div>
    <div class="min-w-0">
        <dt class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
            {m.admin_import_root_nanoid_label()}
        </dt>
        <dd class="mt-0.5 flex flex-wrap items-baseline gap-2 text-xs text-gray-800">
            <code class="font-mono text-[11px]">{importRecord.root_nanoid}</code>
            {#if document.has_book}
                <a
                    class="text-blue-700 no-underline hover:underline"
                    href={`/documents/${importRecord.root_nanoid}/`}
                >
                    {m.admin_import_open_document()}
                </a>
            {/if}
        </dd>
    </div>
    {#if importRecord.root_slug}
        <div class="min-w-0">
            <dt class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_import_root_slug_label()}
            </dt>
            <dd class="mt-0.5 break-all font-mono text-[11px] text-gray-800">{importRecord.root_slug}</dd>
        </div>
    {/if}
    <div>
        <dt class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
            {m.admin_import_created_label()}
        </dt>
        <dd class="mt-0.5 text-xs text-gray-800">{formatDateTime(importRecord.created_at)}</dd>
    </div>
    {#if importRecord.requested_at}
        <div>
            <dt class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_import_requested_label()}
            </dt>
            <dd class="mt-0.5 text-xs text-gray-800">{formatDateTime(importRecord.requested_at)}</dd>
        </div>
    {/if}
    {#if importRecord.finished_at}
        <div>
            <dt class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_import_finished_label()}
            </dt>
            <dd class="mt-0.5 text-xs text-gray-800">{formatDateTime(importRecord.finished_at)}</dd>
        </div>
    {/if}
    <div class="min-w-0">
        <dt class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
            {m.admin_import_total_duration_label()}
        </dt>
        <dd class="mt-0.5 text-base font-bold tabular-nums text-blue-700">
            {importDurationText()}
            {#if importDurationInProgress()}
                <span class="ml-1 text-[11px] font-medium text-blue-600">
                    {m.admin_import_duration_in_progress()}
                </span>
            {/if}
        </dd>
    </div>
    {#if importRecord.pause_at_stage}
        <div>
            <dt class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_import_pause_label()}
            </dt>
            <dd class="mt-0.5 text-xs text-gray-800">{stageLabel(importRecord.pause_at_stage)}</dd>
        </div>
    {/if}
    {#if importRecord.slug_conflict_root_nanoid}
        <div class="min-w-0">
            <dt class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_import_slug_conflict_label()}
            </dt>
            <dd class="mt-0.5 flex flex-wrap items-baseline gap-2 text-xs text-gray-800">
                <a
                    class="text-blue-700 no-underline hover:underline"
                    href={`/documents/${importRecord.slug_conflict_root_nanoid}/`}
                >
                    {importRecord.slug_conflict_root_nanoid}
                </a>
                {#if importRecord.slug_confirmed_at}
                    <span class="text-gray-500">
                        {m.admin_import_slug_confirmed_label()}
                        {formatDateTime(importRecord.slug_confirmed_at)}
                    </span>
                {/if}
            </dd>
        </div>
    {/if}
</dl>

{#if importRecord.last_error}
    <section
        class="mt-3 rounded-sm border border-red-200 bg-red-50 px-3 py-2.5"
        aria-labelledby="import-last-error-title"
        role="alert"
    >
        <h2
            id="import-last-error-title"
            class="text-xs font-bold text-red-900"
        >
            {m.admin_import_last_error_title()}
        </h2>
        <pre class="mt-1 whitespace-pre-wrap break-words text-xs text-red-800">{importRecord.last_error}</pre>
    </section>
{/if}

<section
    class="mt-4 rounded-sm border border-gray-200 bg-white px-4 py-3"
    aria-labelledby="import-actions-title"
>
    <h2
        id="import-actions-title"
        class="text-lg font-bold"
    >
        {m.admin_import_actions_title()}
    </h2>

    {#if activeJob}
        <p
            class="mt-1 text-xs text-amber-800"
            role="status"
        >
            {m.admin_import_action_active_job_hint()}
        </p>
    {/if}
    {#if importRecord.pause_now_requested_at}
        <p
            class="mt-1 text-xs font-medium text-amber-800"
            role="status"
        >
            {m.admin_import_action_pause_now_requested()}
        </p>
    {/if}

    <div class="mt-3 flex flex-col gap-4">
        {#if canEditAuthors}
            <form
                {...confirmImportAuthors}
                class="max-w-xl rounded-sm border px-3 py-2.5 {importRecord.authors_confirmation_required
                    ? 'border-amber-200 bg-amber-50'
                    : 'border-gray-200'}"
            >
                <input {...confirmImportAuthors.fields.id.as("hidden", importRecord.id)} />
                {#if importRecord.authors_confirmation_required}
                    <p class="mb-2 text-xs text-amber-900">
                        {metadataResult.unknown_authors?.length > 0
                            ? m.admin_import_authors_unknown({ names: metadataResult.unknown_authors.join(", ") })
                            : m.admin_import_authors_missing()}
                    </p>
                {/if}
                {#if metadataResult.channel}
                    <p class="mb-2 text-xs text-gray-700">
                        {m.admin_import_authors_channel({ channel: metadataResult.channel })}
                    </p>
                {/if}
                <label class="flex flex-col gap-1 text-xs font-semibold text-gray-700">
                    <span>{m.admin_import_authors_label()}</span>
                    <textarea
                        {...confirmImportAuthors.fields.authors.as("text", currentAuthors.join("\n"))}
                        class="w-full rounded-sm border border-gray-300 bg-white px-2 py-1.5 text-sm font-normal text-gray-900 focus-visible:outline-2 focus-visible:outline-blue-600"
                        rows={Math.max(2, currentAuthors.length)}
                        required></textarea>
                </label>
                <p class="mt-1 text-[11px] text-gray-600">
                    {m.admin_import_authors_hint()}
                    {#if ["succeeded", "failed", "cancelled"].includes(importRecord.state)}
                        {m.admin_import_authors_rerun_hint({ stage: stageLabel("markdown") })}
                    {/if}
                </p>
                <button
                    class="mt-2 cursor-pointer rounded-sm bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                    type="submit"
                    disabled={confirmImportAuthors.pending > 0}
                >
                    {confirmImportAuthors.pending > 0
                        ? m.admin_import_action_pending()
                        : importRecord.authors_confirmation_required
                          ? m.admin_import_authors_confirm()
                          : m.admin_import_authors_save()}
                </button>
            </form>
        {/if}
        {@render actionFeedback(confirmImportAuthors.result, m.admin_import_authors_success())}

        {#if isWaitingForSlug}
            <div>
                <form
                    {...confirmImport}
                    class="flex flex-wrap items-center gap-2"
                >
                    <input {...confirmImport.fields.id.as("hidden", importRecord.id)} />
                    <button
                        class="cursor-pointer rounded-sm bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                        type="submit"
                        disabled={confirmImport.pending > 0}
                    >
                        {confirmImport.pending > 0 ? m.admin_import_action_pending() : m.admin_import_action_confirm()}
                    </button>
                </form>
            </div>
        {/if}

        {#if (importRecord.state === "pending" || importRecord.state === "running") && !importRecord.pause_now_requested_at}
            <div>
                <form
                    {...pauseNowImport}
                    class="flex flex-wrap items-center gap-2"
                >
                    <input {...pauseNowImport.fields.id.as("hidden", importRecord.id)} />
                    <button
                        class="cursor-pointer rounded-sm border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-60"
                        type="submit"
                        disabled={pauseNowImport.pending > 0}
                    >
                        {pauseNowImport.pending > 0
                            ? m.admin_import_action_pending()
                            : m.admin_import_action_pause_now()}
                    </button>
                </form>
                <p class="mt-1 text-xs text-gray-600">{m.admin_import_action_pause_now_hint()}</p>
            </div>
        {/if}

        {#if pauseableStages.length > 0 && importRecord.state !== "succeeded" && importRecord.state !== "failed" && importRecord.state !== "cancelled"}
            <div>
                <form
                    {...pauseImport}
                    class="flex flex-wrap items-end gap-2"
                >
                    <input {...pauseImport.fields.id.as("hidden", importRecord.id)} />
                    <label class="flex flex-col gap-1 text-xs font-semibold text-gray-700">
                        <span>{m.admin_import_action_pause_stage_label()}</span>
                        <select
                            {...pauseImport.fields.stage.as("select")}
                            class="rounded-sm border border-gray-300 bg-white px-2 py-1.5 text-sm font-normal text-gray-900 focus-visible:outline-2 focus-visible:outline-blue-600"
                            disabled={pauseImport.pending > 0}
                        >
                            {#each pauseableStages as stage (stage.id)}
                                <option value={stage.stage}>{stageLabel(stage.stage)}</option>
                            {/each}
                        </select>
                    </label>
                    <button
                        class="cursor-pointer rounded-sm border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
                        type="submit"
                        disabled={pauseImport.pending > 0}
                    >
                        {pauseImport.pending > 0 ? m.admin_import_action_pending() : m.admin_import_action_pause()}
                    </button>
                </form>
            </div>
        {/if}

        {#if importRecord.state === "paused" || importRecord.pause_at_stage || importRecord.pause_now_requested_at}
            <div>
                <form
                    {...resumeImport}
                    class="flex flex-wrap items-center gap-2"
                >
                    <input {...resumeImport.fields.id.as("hidden", importRecord.id)} />
                    <button
                        class="cursor-pointer rounded-sm bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                        type="submit"
                        disabled={resumeImport.pending > 0}
                    >
                        {resumeImport.pending > 0 ? m.admin_import_action_pending() : m.admin_import_action_resume()}
                    </button>
                </form>
            </div>
        {/if}

        {#if rerunStages.length > 0}
            <div>
                <form
                    {...rerunImport}
                    class="flex flex-wrap items-end gap-2"
                >
                    <input {...rerunImport.fields.id.as("hidden", importRecord.id)} />
                    <label class="flex flex-col gap-1 text-xs font-semibold text-gray-700">
                        <span>{m.admin_import_action_rerun_stage_label()}</span>
                        <select
                            {...rerunImport.fields.from_stage.as("select")}
                            class="rounded-sm border border-gray-300 bg-white px-2 py-1.5 text-sm font-normal text-gray-900 focus-visible:outline-2 focus-visible:outline-blue-600"
                            disabled={activeJob || rerunImport.pending > 0}
                        >
                            {#each rerunStages as stage (stage.id)}
                                <option value={stage.stage}>{stageLabel(stage.stage)}</option>
                            {/each}
                        </select>
                    </label>
                    <button
                        class="cursor-pointer rounded-sm border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
                        type="submit"
                        disabled={activeJob || rerunImport.pending > 0}
                    >
                        {rerunImport.pending > 0 ? m.admin_import_action_pending() : m.admin_import_action_rerun()}
                    </button>
                </form>
            </div>
        {/if}

        {#if hasAnyStageCache}
            <div class="border-t border-gray-200 pt-3">
                {#if !confirmingClearAllCache}
                    <button
                        class="cursor-pointer rounded-sm border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-60"
                        type="button"
                        disabled={activeJob || clearAllImportCache.pending > 0}
                        onclick={askClearAllCache}
                    >
                        {clearAllImportCache.pending > 0
                            ? m.admin_import_action_pending()
                            : m.admin_import_cache_clear_all_action()}
                    </button>
                {:else}
                    <div
                        class="rounded-sm border border-amber-200 bg-amber-50 px-3 py-2.5"
                        role="alertdialog"
                        aria-labelledby="clear-all-cache-confirm-title"
                    >
                        <p
                            id="clear-all-cache-confirm-title"
                            class="text-xs font-semibold text-amber-900"
                        >
                            {m.admin_import_cache_clear_all_confirm()}
                        </p>
                        <p class="mt-1 text-[11px] text-amber-800">
                            {m.admin_import_cache_clear_all_hint()}
                        </p>
                        <form
                            {...clearAllImportCache}
                            class="mt-2 flex flex-col gap-2"
                        >
                            <input {...clearAllImportCache.fields.id.as("hidden", importRecord.id)} />
                            <label class="flex items-start gap-2 text-xs text-amber-900">
                                <input
                                    {...clearAllImportCache.fields.llm.as("checkbox")}
                                    class="mt-0.5"
                                    disabled={clearAllImportCache.pending > 0}
                                />
                                <span>{m.admin_import_cache_clear_llm_label()}</span>
                            </label>
                            <p class="text-[11px] text-amber-800">{m.admin_import_cache_clear_llm_hint()}</p>
                            <div class="flex flex-wrap items-center gap-2">
                                <button
                                    class="cursor-pointer rounded-sm bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                                    type="submit"
                                    disabled={activeJob || clearAllImportCache.pending > 0}
                                >
                                    {clearAllImportCache.pending > 0
                                        ? m.admin_import_action_pending()
                                        : m.admin_import_cache_clear_all_confirm_button()}
                                </button>
                                <button
                                    class="cursor-pointer rounded-sm border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                                    type="button"
                                    onclick={cancelClearAllCache}
                                >
                                    {m.admin_import_action_cancel()}
                                </button>
                            </div>
                        </form>
                    </div>
                {/if}
            </div>
        {/if}

        {#if canCancelImport()}
            <div class="border-t border-gray-200 pt-3">
                <h3 class="text-sm font-bold text-red-800">{m.admin_import_action_cancel_import_title()}</h3>
                <p class="mt-1 text-xs text-gray-600">{m.admin_import_action_cancel_import_hint()}</p>

                {#if !confirmingCancel}
                    <button
                        class="mt-2 cursor-pointer rounded-sm border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                        type="button"
                        bind:this={cancelTriggerButton}
                        disabled={cancelImport.pending > 0}
                        onclick={askCancelConfirm}
                    >
                        {cancelImport.pending > 0
                            ? m.admin_import_action_pending()
                            : m.admin_import_action_cancel_import()}
                    </button>
                {:else}
                    <div
                        class="mt-2 rounded-sm border border-red-200 bg-red-50 px-3 py-2.5"
                        role="alertdialog"
                        aria-labelledby="cancel-import-confirm-title"
                    >
                        <p
                            id="cancel-import-confirm-title"
                            class="text-xs font-semibold text-red-900"
                        >
                            {m.admin_import_action_cancel_import_confirm()}
                        </p>
                        <div class="mt-2 flex flex-wrap items-center gap-2">
                            <form {...cancelImport}>
                                <input {...cancelImport.fields.id.as("hidden", importRecord.id)} />
                                <button
                                    class="cursor-pointer rounded-sm bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
                                    type="submit"
                                    bind:this={cancelConfirmButton}
                                    disabled={cancelImport.pending > 0}
                                >
                                    {cancelImport.pending > 0
                                        ? m.admin_import_action_pending()
                                        : m.admin_import_action_cancel_import_confirm_button()}
                                </button>
                            </form>
                            <button
                                class="cursor-pointer rounded-sm border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                                type="button"
                                onclick={cancelCancelConfirm}
                            >
                                {m.admin_import_action_cancel()}
                            </button>
                        </div>
                    </div>
                {/if}
            </div>
        {/if}

        {#if document.has_book && importRecord.root_nanoid}
            <div class="border-t border-gray-200 pt-3">
                <h3 class="text-sm font-bold text-red-800">{m.admin_import_action_delete_title()}</h3>
                <p class="mt-1 text-xs text-gray-600">{m.admin_import_action_delete_hint()}</p>

                {#if !confirmingDelete}
                    <button
                        class="mt-2 cursor-pointer rounded-sm border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                        type="button"
                        bind:this={deleteTriggerButton}
                        disabled={activeJob || deleteBookForm.pending > 0}
                        onclick={askDeleteConfirm}
                    >
                        {deleteBookForm.pending > 0 ? m.admin_import_action_pending() : m.admin_import_action_delete()}
                    </button>
                {:else}
                    <div
                        class="mt-2 rounded-sm border border-red-200 bg-red-50 px-3 py-2.5"
                        role="alertdialog"
                        aria-labelledby="delete-book-confirm-title"
                    >
                        <p
                            id="delete-book-confirm-title"
                            class="text-xs font-semibold text-red-900"
                        >
                            {m.admin_import_action_delete_confirm()}
                        </p>
                        <div class="mt-2 flex flex-wrap items-center gap-2">
                            <form {...deleteBookForm}>
                                <input {...deleteBookForm.fields.nanoid.as("hidden", importRecord.root_nanoid)} />
                                <button
                                    class="cursor-pointer rounded-sm bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
                                    type="submit"
                                    bind:this={deleteConfirmButton}
                                    disabled={activeJob || deleteBookForm.pending > 0}
                                >
                                    {deleteBookForm.pending > 0
                                        ? m.admin_import_action_pending()
                                        : m.admin_import_action_delete_confirm_button()}
                                </button>
                            </form>
                            <button
                                class="cursor-pointer rounded-sm border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                                type="button"
                                onclick={cancelDeleteConfirm}
                            >
                                {m.admin_import_action_cancel()}
                            </button>
                        </div>
                    </div>
                {/if}
            </div>
        {/if}

        {@render actionFeedback(confirmImport.result, m.admin_import_action_confirm_success())}
        {@render actionFeedback(
            pauseImport.result,
            pauseImport.result?.ok
                ? m.admin_import_action_pause_success({ stage: stageLabel(pauseImport.result.stage) })
                : "",
        )}
        {@render actionFeedback(pauseNowImport.result, m.admin_import_action_pause_now_success())}
        {@render actionFeedback(cancelImport.result, m.admin_import_action_cancel_import_success())}
        {@render actionFeedback(resumeImport.result, m.admin_import_action_resume_success())}
        {@render actionFeedback(
            rerunImport.result,
            rerunImport.result?.ok
                ? m.admin_import_action_rerun_success({ stage: stageLabel(rerunImport.result.from_stage) })
                : "",
        )}
        {@render actionFeedback(
            clearImportCacheAndRerun.result,
            clearImportCacheAndRerun.result?.ok && clearImportCacheAndRerun.result.from_stage
                ? m.admin_import_cache_clear_success({
                      stage: stageLabel(clearImportCacheAndRerun.result.from_stage),
                  })
                : "",
        )}
        {@render actionFeedback(
            clearAllImportCache.result,
            clearAllImportCache.result?.ok
                ? m.admin_import_cache_clear_all_success({
                      count: clearAllImportCache.result.deleted_objects ?? 0,
                  })
                : "",
        )}
        {@render actionFeedback(deleteBookForm.result, "")}
    </div>
</section>

<section
    class="mt-5"
    aria-labelledby="import-stages-title"
>
    <h2
        id="import-stages-title"
        class="mb-2 text-lg font-bold"
    >
        {m.admin_import_stages_title()}
    </h2>
    <ol class="flex list-none flex-col gap-2.5 p-0">
        {#each document.stages as stage (stage.id)}
            {const artifacts = $derived(stageArtifacts(stage))}
            {const duration = $derived(stageDurationText(stage))}
            {const durationInProgress = $derived(stageDurationInProgress(stage))}
            <li class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 class="text-sm font-bold text-gray-900">
                        {stage.position}. {stageLabel(stage.stage)}
                        <code class="ml-1 text-[11px] font-normal text-gray-500">{stage.stage}</code>
                    </h3>
                    <div class="flex flex-wrap items-center justify-end gap-2">
                        <span
                            class="inline-flex items-baseline gap-1 rounded-sm border px-1.5 py-0.5 text-[11px] tabular-nums {duration ===
                            '—'
                                ? 'border-gray-200 bg-gray-50 text-gray-400'
                                : 'border-blue-200 bg-blue-50 text-blue-700'}"
                        >
                            <span
                                class="text-[9px] font-bold uppercase tracking-wider {duration === '—'
                                    ? 'text-gray-400'
                                    : 'text-blue-600'}"
                            >
                                {m.admin_import_stage_duration_label()}
                            </span>
                            <strong class="font-semibold">{duration}</strong>
                            {#if durationInProgress}
                                <span class="text-[10px] font-medium text-blue-600">
                                    {m.admin_import_duration_in_progress()}
                                </span>
                            {/if}
                        </span>
                        <span
                            class="inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold {stateClass(
                                stage.state,
                            )}"
                        >
                            {stateLabel(stage.state)}
                        </span>
                    </div>
                </div>

                {#if stage.started_at || stage.finished_at}
                    <p class="mt-1 text-[11px] text-gray-500">
                        {#if stage.started_at}
                            {m.admin_import_stage_started({ date: formatDateTime(stage.started_at) })}
                        {/if}
                        {#if stage.started_at && stage.finished_at}
                            <span
                                class="mx-1"
                                aria-hidden="true"
                            >
                                ·
                            </span>
                        {/if}
                        {#if stage.finished_at}
                            {m.admin_import_stage_finished({ date: formatDateTime(stage.finished_at) })}
                        {/if}
                    </p>
                {/if}

                {#if stage.progress && ["running", "paused", "failed"].includes(stage.state)}
                    {@render stageProgress(stage.progress, stage.state === "running")}
                {/if}

                {#if stage.error}
                    <div
                        class="mt-2 rounded-sm border border-red-200 bg-red-50 px-2 py-1.5"
                        role="alert"
                    >
                        <p class="text-[11px] font-semibold text-red-800">{m.admin_import_task_error()}</p>
                        <pre class="mt-0.5 whitespace-pre-wrap break-words text-[11px] text-red-800">{stage.error}</pre>
                    </div>
                {/if}

                {#if stage.result?.pdf}
                    {const pdf = $derived(stage.result.pdf)}
                    <dl class="mt-2 grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3">
                        <div>
                            <dt class="text-[11px] font-semibold text-gray-600">{m.admin_import_pdf_pages_label()}</dt>
                            <dd class="tabular-nums text-gray-800">
                                {m.admin_import_pdf_pages_value({ read: pdf.pages_read, kept: pdf.pages_kept })}
                            </dd>
                        </div>
                        <div>
                            <dt class="text-[11px] font-semibold text-gray-600">{m.admin_import_pdf_cost_label()}</dt>
                            <dd class="tabular-nums text-gray-800">{formatUsd(pdf.cost_usd)}</dd>
                        </div>
                        <div>
                            <dt class="text-[11px] font-semibold text-gray-600">
                                {m.admin_import_pdf_orphan_notes_label()}
                            </dt>
                            <dd class="tabular-nums text-gray-800">{pdf.orphan_notes}</dd>
                        </div>
                        <!-- An import from before these checks has no word count. -->
                        {#if pdf.words !== undefined}
                            <div>
                                <dt class="text-[11px] font-semibold text-gray-600">
                                    {m.admin_import_epub_missing_words_label()}
                                </dt>
                                <dd class="break-words tabular-nums text-gray-800">
                                    {m.admin_import_epub_missing_words_value({
                                        missing: pdf.missing_words,
                                        total: pdf.words,
                                    })}
                                    {#if pdf.missing_word_list.length > 0}({pdf.missing_word_list.join(", ")}){/if}
                                </dd>
                            </div>
                            <div>
                                <dt class="text-[11px] font-semibold text-gray-600">
                                    {m.admin_import_pdf_added_words_label()}
                                </dt>
                                <dd class="break-words tabular-nums text-gray-800">
                                    {pdf.added_words}
                                    {#if pdf.added_word_list.length > 0}({pdf.added_word_list.join(", ")}){/if}
                                </dd>
                            </div>
                            <div>
                                <dt class="text-[11px] font-semibold text-gray-600">
                                    {m.admin_import_pdf_note_problems_label()}
                                </dt>
                                <dd class="break-words tabular-nums text-gray-800">
                                    {pdf.note_problems.length}
                                    {#if pdf.note_problems.length > 0}({pdf.note_problems.join("; ")}){/if}
                                </dd>
                            </div>
                        {/if}
                        <div class="sm:col-span-3">
                            <dt class="text-[11px] font-semibold text-gray-600">
                                {m.admin_import_pdf_flagged_label()}
                            </dt>
                            <dd class="break-words tabular-nums text-gray-800">
                                {#if pdf.flagged_pages.length > 0}
                                    {pdf.flagged_pages.length} ({pdf.flagged_pages.join(", ")})
                                {:else}
                                    0
                                {/if}
                            </dd>
                        </div>
                    </dl>
                {/if}

                {#if stage.result?.video}
                    {const video = $derived(stage.result.video)}
                    <dl class="mt-2 grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3">
                        <div>
                            <dt class="text-[11px] font-semibold text-gray-600">
                                {m.admin_import_epub_missing_words_label()}
                            </dt>
                            <dd class="tabular-nums text-gray-800">
                                {m.admin_import_epub_missing_words_value({
                                    missing: video.missing_words,
                                    total: video.words,
                                })}
                            </dd>
                        </div>
                        <div>
                            <dt class="text-[11px] font-semibold text-gray-600">
                                {m.admin_import_video_timecodes_label()}
                            </dt>
                            <dd class="tabular-nums text-gray-800">
                                {m.admin_import_video_timecodes_value({
                                    dated: video.paragraphs_with_timecode,
                                    total: video.paragraphs,
                                })}
                            </dd>
                        </div>
                        {#if SPEAKER_KEYS[video.speaker_attribution]}
                            <div>
                                <dt class="text-[11px] font-semibold text-gray-600">
                                    {m.admin_import_video_speakers_label()}
                                </dt>
                                <dd class="text-gray-800">
                                    {m[SPEAKER_KEYS[video.speaker_attribution]]({
                                        percent: Math.round((video.unidentified_share ?? 0) * 100),
                                    })}
                                </dd>
                            </div>
                        {/if}
                        <div>
                            <dt class="text-[11px] font-semibold text-gray-600">{m.admin_import_pdf_cost_label()}</dt>
                            <dd class="tabular-nums text-gray-800">{formatUsd(video.cost_usd)}</dd>
                        </div>
                    </dl>
                {/if}

                {#if stage.result?.epub}
                    {const epub = $derived(stage.result.epub)}
                    <dl class="mt-2 grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3">
                        <div>
                            <dt class="text-[11px] font-semibold text-gray-600">
                                {m.admin_import_epub_missing_words_label()}
                            </dt>
                            <dd class="break-words tabular-nums text-gray-800">
                                {m.admin_import_epub_missing_words_value({
                                    missing: epub.missing_words,
                                    total: epub.words,
                                })}
                                {#if epub.missing_word_list.length > 0}
                                    ({epub.missing_word_list.join(", ")})
                                {/if}
                            </dd>
                        </div>
                        <div>
                            <dt class="text-[11px] font-semibold text-gray-600">
                                {m.admin_import_epub_role_errors_label()}
                            </dt>
                            <dd class="tabular-nums text-gray-800">{epub.role_errors.length}</dd>
                        </div>
                        <div>
                            <dt class="text-[11px] font-semibold text-gray-600">
                                {m.admin_import_pdf_cost_label()}
                            </dt>
                            <dd class="tabular-nums text-gray-800">{formatUsd(epub.cost_usd)}</dd>
                        </div>
                        {#if epub.labelled_blocks !== undefined}
                            <div>
                                <dt class="text-[11px] font-semibold text-gray-600">
                                    {m.admin_import_epub_labelled_blocks_label()}
                                </dt>
                                <dd class="tabular-nums text-gray-800">{epub.labelled_blocks}</dd>
                            </div>
                            <div>
                                <dt class="text-[11px] font-semibold text-gray-600">
                                    {m.admin_import_epub_style_conflicts_label()}
                                </dt>
                                <dd class="tabular-nums text-gray-800">{epub.style_conflicts}</dd>
                            </div>
                            <div>
                                <dt class="text-[11px] font-semibold text-gray-600">
                                    {m.admin_import_epub_removed_page_numbers_label()}
                                </dt>
                                <dd class="tabular-nums text-gray-800">{epub.removed_page_numbers}</dd>
                            </div>
                            <div>
                                <dt class="text-[11px] font-semibold text-gray-600">
                                    {m.admin_import_epub_added_spaces_label()}
                                </dt>
                                <dd class="tabular-nums text-gray-800">{epub.added_spaces}</dd>
                            </div>
                        {/if}
                        <div class="sm:col-span-3">
                            <dt class="text-[11px] font-semibold text-gray-600">
                                {m.admin_import_epub_removed_sections_label()}
                            </dt>
                            <dd class="break-words text-gray-800">
                                {epub.removed_sections.length}
                                {#if epub.removed_sections.length > 0}
                                    : {epub.removed_sections
                                        .map(({ title, words }) =>
                                            m.admin_import_epub_removed_section({ title, words }),
                                        )
                                        .join(", ")}
                                {/if}
                            </dd>
                        </div>
                    </dl>
                {/if}

                {#if stage.tasks?.length}
                    <details
                        class="mt-2"
                        open={stage.state === "running" || stage.state === "failed"}
                    >
                        <summary class="cursor-pointer text-xs font-semibold text-gray-700">
                            {m.admin_import_stage_tasks_title({ count: stage.tasks.length })}
                        </summary>
                        {@render taskTree(stage.tasks)}
                    </details>
                {/if}

                {#if artifacts.length > 0}
                    <div class="mt-2">
                        <h4 class="text-[11px] font-semibold text-gray-600">
                            {m.admin_import_stage_artifacts_title()}
                        </h4>
                        <ul class="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                            {#each artifacts as artifact (artifact)}
                                {const downloadHref = $derived(artifactHref(stage.stage, artifact))}
                                {const previewHref = $derived(artifactPreviewHref(stage.stage, artifact))}
                                {#if previewHref}
                                    <li>
                                        <a
                                            class="text-blue-700 underline hover:text-blue-900"
                                            href={previewHref}
                                        >
                                            {m.admin_import_stage_artifact_view({ name: artifact })}
                                        </a>
                                    </li>
                                {:else if downloadHref}
                                    <li>
                                        <a
                                            class="text-blue-700 underline hover:text-blue-900"
                                            href={downloadHref}
                                            download
                                        >
                                            {artifact.endsWith("/")
                                                ? m.admin_import_stage_artifact_download_archive({
                                                      name: artifact,
                                                  })
                                                : m.admin_import_stage_artifact_download({ name: artifact })}
                                        </a>
                                    </li>
                                {/if}
                            {/each}
                        </ul>
                    </div>
                {/if}

                {#if hasResultDetails(stage)}
                    <details class="mt-2">
                        <summary class="cursor-pointer text-xs font-semibold text-gray-600">
                            {m.admin_import_stage_result_details()}
                        </summary>
                        <pre
                            class="mt-1 overflow-x-auto rounded-sm bg-gray-50 p-2 text-[11px] text-gray-700">{JSON.stringify(
                                stage.result,
                                null,
                                2,
                            )}</pre>
                    </details>
                {/if}

                {#if !activeJob && isCacheClearableImportStage(stage.stage) && stage.artifact_prefix}
                    <div class="mt-2 border-t border-gray-100 pt-2">
                        {#if confirmingCacheClear !== stage.stage}
                            <button
                                class="cursor-pointer rounded-sm border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-60"
                                type="button"
                                disabled={clearImportCacheAndRerun.pending > 0}
                                onclick={() => askCacheClear(stage.stage)}
                            >
                                {m.admin_import_cache_clear_action()}
                            </button>
                        {:else}
                            <div
                                class="rounded-sm border border-amber-200 bg-amber-50 px-3 py-2.5"
                                role="alertdialog"
                                aria-labelledby={`cache-clear-confirm-title-${stage.stage}`}
                            >
                                <p
                                    id={`cache-clear-confirm-title-${stage.stage}`}
                                    class="text-xs font-semibold text-amber-900"
                                >
                                    {m.admin_import_cache_clear_confirm({ stage: stageLabel(stage.stage) })}
                                </p>
                                <p class="mt-1 text-[11px] text-amber-800">
                                    {m.admin_import_cache_clear_hint()}
                                </p>
                                <form
                                    {...clearImportCacheAndRerun}
                                    class="mt-2 flex flex-col gap-2"
                                >
                                    <input {...clearImportCacheAndRerun.fields.id.as("hidden", importRecord.id)} />
                                    <input {...clearImportCacheAndRerun.fields.stage.as("hidden", stage.stage)} />
                                    <label class="flex items-start gap-2 text-xs text-amber-900">
                                        <input
                                            {...clearImportCacheAndRerun.fields.llm.as("checkbox")}
                                            class="mt-0.5"
                                            disabled={clearImportCacheAndRerun.pending > 0}
                                        />
                                        <span>{m.admin_import_cache_clear_llm_label()}</span>
                                    </label>
                                    <p class="text-[11px] text-amber-800">
                                        {m.admin_import_cache_clear_llm_hint()}
                                    </p>
                                    <div class="flex flex-wrap items-center gap-2">
                                        <button
                                            class="cursor-pointer rounded-sm bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                                            type="submit"
                                            disabled={clearImportCacheAndRerun.pending > 0}
                                        >
                                            {clearImportCacheAndRerun.pending > 0
                                                ? m.admin_import_action_pending()
                                                : m.admin_import_cache_clear_confirm_button()}
                                        </button>
                                        <button
                                            class="cursor-pointer rounded-sm border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                                            type="button"
                                            onclick={cancelCacheClear}
                                        >
                                            {m.admin_import_action_cancel()}
                                        </button>
                                    </div>
                                </form>
                            </div>
                        {/if}
                    </div>
                {/if}
            </li>
        {/each}
    </ol>
</section>

<section
    class="mt-5"
    aria-labelledby="import-costs-title"
>
    <h2
        id="import-costs-title"
        class="mb-2 text-lg font-bold"
    >
        {m.admin_import_costs_title()}
    </h2>
    <p class="text-sm text-gray-800">
        {m.admin_import_cost_total({ amount: formatUsd(document.cost.total_usd) })}
        <span
            class="mx-1 text-gray-400"
            aria-hidden="true"
        >
            ·
        </span>
        {m.admin_import_cost_calls({ count: document.cost.entries })}
    </p>
    {#if document.cost.has_unknown_amount}
        <p
            class="mt-1 text-xs text-amber-800"
            role="status"
        >
            {m.admin_import_cost_unknown()}
        </p>
    {/if}

    {#if document.cost.lines?.length > 0}
        <div class="mt-2 overflow-x-auto">
            <table class="w-full min-w-[640px] border-collapse text-xs">
                <thead>
                    <tr>
                        <th
                            class="border-b border-gray-300 pb-1.5 pr-3 pl-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                            scope="col"
                        >
                            {m.admin_import_cost_column_date()}
                        </th>
                        <th
                            class="border-b border-gray-300 pb-1.5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                            scope="col"
                        >
                            {m.admin_import_cost_column_stage()}
                        </th>
                        <th
                            class="border-b border-gray-300 pb-1.5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                            scope="col"
                        >
                            {m.admin_import_cost_column_model()}
                        </th>
                        <th
                            class="border-b border-gray-300 pb-1.5 pr-3 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                            scope="col"
                        >
                            {m.admin_import_cost_column_tokens()}
                        </th>
                        <th
                            class="border-b border-gray-300 pb-1.5 pr-2 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                            scope="col"
                        >
                            {m.admin_import_cost_column_amount()}
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {#each document.cost.lines as line (line.id)}
                        <tr>
                            <td class="border-b border-gray-100 py-1.5 pr-3 pl-2 text-gray-600">
                                {formatDateTime(line.created_at)}
                            </td>
                            <td class="border-b border-gray-100 py-1.5 pr-3 text-gray-700">
                                {line.stage ? stageLabel(line.stage) : "—"}
                            </td>
                            <td class="border-b border-gray-100 py-1.5 pr-3 text-gray-700">
                                {line.provider} / {line.model}
                            </td>
                            <td class="border-b border-gray-100 py-1.5 pr-3 text-right tabular-nums text-gray-700">
                                {integerFormatter.format(line.input_tokens)} / {integerFormatter.format(
                                    line.output_tokens,
                                )}
                                {#if line.audio_seconds > 0}
                                    <div>
                                        {m.admin_costs_audio_duration({
                                            duration: formatTimecode(Math.round(line.audio_seconds)),
                                        })}
                                    </div>
                                {/if}
                            </td>
                            <td class="border-b border-gray-100 py-1.5 pr-2 text-right tabular-nums text-gray-800">
                                {line.amount_usd === null
                                    ? m.admin_import_cost_amount_unknown()
                                    : formatUsd(line.amount_usd)}
                            </td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </div>
    {:else}
        <p class="mt-2 text-sm text-gray-500 italic">{m.admin_import_cost_empty()}</p>
    {/if}
</section>
