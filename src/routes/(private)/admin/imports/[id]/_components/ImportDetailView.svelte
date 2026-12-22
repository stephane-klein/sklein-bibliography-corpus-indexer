<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatFileSize } from "#lib/shared/format-file-size.js";
    import { formatUsd } from "#lib/shared/format-usd.js";
    import { importArtifactUrl } from "#lib/shared/import-artifacts.js";

    let { document, connected, onreconnect } = $props();

    const importRecord = $derived(document.import);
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
        skipped: "admin_imports_state_skipped",
    };

    const STAGE_KEYS = {
        metadata: "admin_import_stage_metadata",
        toc_review: "admin_import_stage_toc_review",
        markdown: "admin_import_stage_markdown",
        markdown_clean: "admin_import_stage_markdown_clean",
        chunks: "admin_import_stage_chunks",
        embeddings: "admin_import_stage_embeddings",
        index: "admin_import_stage_index",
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

    function stageLabel(stage) {
        return m[STAGE_KEYS[stage] ?? "admin_import_stage_metadata"]();
    }

    function formatDateTime(value) {
        if (!value) return "—";

        const date = new Date(value);

        return Number.isNaN(date.getTime()) ? "—" : dateTimeFormatter.format(date);
    }

    function artifactHref(stage, artifact) {
        return importArtifactUrl({ importId: document.import.id, stage, artifact });
    }

    function stageArtifacts(stage) {
        if (importRecord?.root_deleted_at && stage.stage === "index") return [];
        return Array.isArray(stage.result?.artifacts) ? stage.result.artifacts : [];
    }

    function hasResultDetails(stage) {
        return stage.result && typeof stage.result === "object" && Object.keys(stage.result).length > 0;
    }

    function pageTitle() {
        if (!importRecord) return m.admin_imports_title();
        return importRecord.title ?? importRecord.source_file_name;
    }
</script>

{#snippet taskTree(tasks)}
    <ul class="ml-3 mt-1 flex list-none flex-col gap-1 border-l border-gray-200 pl-3">
        {#each tasks as task (task.id)}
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

<svelte:head>
    <title>{pageTitle()} — {m.app_name()}</title>
</svelte:head>

<div class="flex flex-wrap items-start justify-between gap-3">
    <div class="min-w-0">
        <h1 class="text-xl font-bold break-words">
            {importRecord.title ?? importRecord.source_file_name}
        </h1>
        <p class="mt-1 text-sm text-gray-600">{importRecord.source_file_name}</p>
    </div>
    <div class="flex flex-wrap items-center gap-2">
        <span class="inline-flex rounded-full px-2 py-0.5 text-xs font-semibold {stateClass(importRecord.state)}">
            {stateLabel(importRecord.state)}
        </span>
        {#if importRecord.root_deleted_at}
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
            {connected ? m.admin_import_live_connected() : m.admin_import_live_disconnected()}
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
            {m.admin_import_source_label()}
        </dt>
        <dd class="mt-0.5 text-xs text-gray-800">
            {importRecord.source_file_name} · {formatFileSize(importRecord.source_byte_size)}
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
            {#if document.has_book && !importRecord.root_deleted_at}
                <a
                    class="text-blue-700 no-underline hover:underline"
                    href={`/documents/${importRecord.root_nanoid}/`}
                >
                    {m.admin_import_open_book()}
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
    {#if importRecord.started_at}
        <div>
            <dt class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_import_started_label()}
            </dt>
            <dd class="mt-0.5 text-xs text-gray-800">{formatDateTime(importRecord.started_at)}</dd>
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
            {@const artifacts = stageArtifacts(stage)}
            <li class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 class="text-sm font-bold text-gray-900">
                        {stage.position}. {stageLabel(stage.stage)}
                        <code class="ml-1 text-[11px] font-normal text-gray-500">{stage.stage}</code>
                    </h3>
                    <span
                        class="inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold {stateClass(stage.state)}"
                    >
                        {stateLabel(stage.state)}
                    </span>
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

                {#if stage.error}
                    <div
                        class="mt-2 rounded-sm border border-red-200 bg-red-50 px-2 py-1.5"
                        role="alert"
                    >
                        <p class="text-[11px] font-semibold text-red-800">{m.admin_import_task_error()}</p>
                        <pre class="mt-0.5 whitespace-pre-wrap break-words text-[11px] text-red-800">{stage.error}</pre>
                    </div>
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
                                {#if artifactHref(stage.stage, artifact)}
                                    <li>
                                        <a
                                            class="text-blue-700 underline hover:text-blue-900"
                                            href={artifactHref(stage.stage, artifact)}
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
