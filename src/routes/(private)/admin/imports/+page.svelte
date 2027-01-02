<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatDateTime } from "#lib/shared/format-date.js";
    import { elapsedSeconds, formatElapsedDuration } from "#lib/shared/format-duration.js";
    import { importSourceLabel, importTitle } from "#lib/shared/import-source-label.js";
    import { formatRelativeTime } from "#lib/shared/format-relative-time.js";
    import { IMPORT_POLL_INTERVAL_SECONDS } from "#lib/shared/import-poll.js";
    import { getImports } from "./_components/imports.remote.js";

    let { data } = $props();

    const imports = $derived.by(() => getImports(data.page));
    const currentImports = $derived(imports.ready ? imports.current : data.imports);
    const locale = $derived(getLocale());

    let now = $state(Date.now());

    $effect(() => {
        const timer = setInterval(() => {
            now = Date.now();
        }, 30_000);

        return () => clearInterval(timer);
    });

    const STATE_KEYS = {
        pending: "admin_imports_state_pending",
        running: "admin_imports_state_running",
        waiting_confirmation: "admin_imports_state_waiting_confirmation",
        paused: "admin_imports_state_paused",
        succeeded: "admin_imports_state_succeeded",
        failed: "admin_imports_state_failed",
        cancelled: "admin_imports_state_cancelled",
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

    function durationText(item) {
        const seconds = elapsedSeconds(item.requested_at, item.finished_at ?? null);

        return seconds === null ? "—" : formatElapsedDuration(seconds);
    }

    function durationInProgress(item) {
        return item.state === "running" && !item.finished_at;
    }

    function lastActivityText(item) {
        return formatRelativeTime(item.last_activity_at, locale, now, {
            justNow: m.admin_imports_last_activity_just_now(),
        });
    }

    function partialLimitsText(item) {
        const parts = [];

        if (item.max_documents != null) {
            parts.push(m.admin_import_partial_max_documents({ count: item.max_documents }));
        }

        if (item.max_chunks_per_document != null) {
            parts.push(m.admin_import_partial_max_chunks({ count: item.max_chunks_per_document }));
        }

        return parts.join(" · ");
    }

    function pageHref(page) {
        return page > 1 ? `/admin/imports/?page=${page}` : "/admin/imports/";
    }
</script>

<svelte:head>
    <title>{m.admin_imports_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <div class="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-xl font-bold">{m.admin_imports_title()}</h1>
        <div class="flex flex-wrap gap-2">
            <a
                class="inline-block rounded-sm bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white no-underline hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600"
                href="/admin/imports/new/file/"
            >
                {m.admin_imports_file_title()}
            </a>
            <a
                class="inline-block rounded-sm bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white no-underline hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600"
                href="/admin/imports/new/youtube/"
            >
                {m.admin_imports_youtube_title()}
            </a>
        </div>
    </div>

    <section aria-labelledby="imports-list-title">
        <div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2
                id="imports-list-title"
                class="text-lg font-bold"
            >
                {m.admin_imports_list_title()}
            </h2>
            {#if imports.ready}
                <div class="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                    <span
                        class="inline-flex items-center gap-1.5"
                        role="status"
                    >
                        <span
                            class={imports.connected
                                ? "h-1.5 w-1.5 rounded-full bg-green-500"
                                : "h-1.5 w-1.5 rounded-full bg-amber-500"}
                            aria-hidden="true"
                        ></span>
                        {imports.connected
                            ? m.admin_import_live_connected({ seconds: IMPORT_POLL_INTERVAL_SECONDS })
                            : m.admin_import_live_disconnected()}
                    </span>
                    {#if !imports.connected}
                        <button
                            class="cursor-pointer rounded-sm border border-gray-300 bg-white px-2 py-0.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                            type="button"
                            onclick={() => imports.reconnect()}
                        >
                            {m.admin_import_live_reconnect()}
                        </button>
                    {/if}
                </div>
            {/if}
        </div>

        {#if imports.error}
            <p
                class="text-sm text-red-700"
                role="alert"
            >
                {m.admin_imports_load_error()}
            </p>
        {:else if currentImports.imports.length === 0}
            <p class="text-sm text-gray-500 italic">{m.admin_imports_empty()}</p>
        {:else}
            <p class="mb-2 text-sm text-gray-600">
                {m.admin_imports_total({ count: currentImports.total })}
            </p>
            <div class="overflow-x-auto">
                <table class="w-full min-w-[760px] border-collapse text-sm">
                    <caption class="sr-only">{m.admin_imports_list_title()}</caption>
                    <thead>
                        <tr>
                            <th
                                class="border-b border-gray-300 pb-1.5 pr-3 pl-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                scope="col"
                            >
                                {m.admin_imports_column_import()}
                            </th>
                            <th
                                class="w-40 border-b border-gray-300 pb-1.5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                scope="col"
                            >
                                {m.admin_imports_column_state()}
                            </th>
                            <th
                                class="w-44 border-b border-gray-300 pb-1.5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                scope="col"
                            >
                                {m.admin_imports_column_progress()}
                            </th>
                            <th
                                class="w-32 border-b border-gray-300 pb-1.5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                scope="col"
                            >
                                {m.admin_imports_column_duration()}
                            </th>
                            <th
                                class="w-32 border-b border-gray-300 pb-1.5 pr-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                scope="col"
                            >
                                {m.admin_imports_column_last_activity()}
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each currentImports.imports as item (item.id)}
                            <tr class="align-top hover:bg-gray-50">
                                <td class="border-b border-gray-200 py-2.5 pr-3 pl-2">
                                    <a
                                        class="font-semibold text-blue-700 no-underline hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
                                        href={`/admin/imports/${item.id}/`}
                                        aria-label={m.admin_imports_open_detail({
                                            name: importTitle(item),
                                        })}
                                    >
                                        {importTitle(item)}
                                    </a>
                                    <div class="mt-0.5 text-xs text-gray-500">
                                        {importSourceLabel(item)}
                                    </div>
                                    {#if partialLimitsText(item)}
                                        <div
                                            class="mt-1 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
                                        >
                                            {m.admin_import_partial_badge()} · {partialLimitsText(item)}
                                        </div>
                                    {/if}
                                </td>
                                <td class="border-b border-gray-200 py-2.5 pr-3">
                                    <span
                                        class="inline-flex rounded-full px-2 py-0.5 text-xs font-semibold {stateClass(
                                            item.state,
                                        )}"
                                    >
                                        {stateLabel(item.state)}
                                    </span>
                                    {#if item.root_deleted_at}
                                        <div class="mt-1 text-xs text-gray-500">{m.admin_imports_deleted()}</div>
                                    {/if}
                                </td>
                                <td class="border-b border-gray-200 py-2.5 pr-3">
                                    <progress
                                        class="block h-1.5 w-28"
                                        max={item.stages_total}
                                        value={item.stages_done}
                                        aria-label={m.admin_imports_stages_progress({
                                            done: item.stages_done,
                                            total: item.stages_total,
                                        })}
                                    ></progress>
                                    <span class="mt-0.5 block text-xs text-gray-500">
                                        {m.admin_imports_stages_progress({
                                            done: item.stages_done,
                                            total: item.stages_total,
                                        })}
                                    </span>
                                </td>
                                <td class="border-b border-gray-200 py-2.5 pr-3">
                                    <span class="block font-semibold tabular-nums text-blue-700">
                                        {durationText(item)}
                                    </span>
                                    {#if durationInProgress(item)}
                                        <span class="mt-0.5 block text-xs text-blue-600">
                                            {m.admin_import_duration_in_progress()}
                                        </span>
                                    {/if}
                                </td>
                                <td class="border-b border-gray-200 py-2.5 pr-2 text-xs text-gray-600">
                                    <time
                                        class="whitespace-nowrap"
                                        datetime={item.last_activity_at}
                                        title={formatDateTime(item.last_activity_at, locale)}
                                    >
                                        {lastActivityText(item)}
                                    </time>
                                </td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>

            <nav
                class="pagination mt-5 flex items-center gap-2 text-sm"
                aria-label={m.admin_imports_pagination_label()}
            >
                {#if currentImports.page > 1}
                    <a
                        href={pageHref(1)}
                        class="text-blue-600 no-underline hover:underline"
                    >
                        {m.pagination_first()}
                    </a>
                    <a
                        href={pageHref(currentImports.page - 1)}
                        class="text-blue-600 no-underline hover:underline"
                    >
                        {m.pagination_prev()}
                    </a>
                {:else}
                    <span class="text-gray-400">{m.pagination_first()}</span>
                    <span class="text-gray-400">{m.pagination_prev()}</span>
                {/if}
                <span class="mx-1 text-gray-300">|</span>
                <span class="text-gray-500">
                    {m.admin_imports_page_info({ page: currentImports.page, total: currentImports.totalPages })}
                </span>
                <span class="mx-1 text-gray-300">|</span>
                {#if currentImports.page < currentImports.totalPages}
                    <a
                        href={pageHref(currentImports.page + 1)}
                        class="text-blue-600 no-underline hover:underline"
                    >
                        {m.pagination_next()}
                    </a>
                    <a
                        href={pageHref(currentImports.totalPages)}
                        class="text-blue-600 no-underline hover:underline"
                    >
                        {m.pagination_last()}
                    </a>
                {:else}
                    <span class="text-gray-400">{m.pagination_next()}</span>
                    <span class="text-gray-400">{m.pagination_last()}</span>
                {/if}
            </nav>
        {/if}
    </section>
</main>
