<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { formatTimecode } from "#lib/shared/video-timecode.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatDate } from "#lib/shared/format-date.js";
    import { formatUsd } from "#lib/shared/format-usd.js";

    let { data } = $props();

    const locale = $derived(getLocale());
    const integerFormatter = $derived(new Intl.NumberFormat(locale));
    const dateTimeFormatter = $derived(new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }));

    const STAGE_KEYS = {
        metadata: "admin_import_stage_metadata",
        toc_review: "admin_import_stage_toc_review",
        markdown: "admin_import_stage_markdown",
        markdown_clean: "admin_import_stage_markdown_clean",
        chunks: "admin_import_stage_chunks",
        embeddings: "admin_import_stage_embeddings",
        index: "admin_import_stage_index",
    };

    function formatNumber(value) {
        return integerFormatter.format(Number(value) || 0);
    }

    function formatDateTime(value) {
        if (!value) return "—";

        const date = new Date(value);

        return Number.isNaN(date.getTime()) ? "—" : dateTimeFormatter.format(date);
    }

    function formatDay(day) {
        return formatDate(`${day}T12:00:00Z`, locale);
    }

    function formatAmount(value) {
        return value === null || value === undefined ? m.admin_costs_amount_unknown() : formatUsd(value);
    }

    function basisLabel(basis) {
        if (basis === "list_price") return m.admin_costs_basis_list_price();
        if (basis === "batch") return m.admin_costs_basis_batch();

        return basis;
    }

    function stageLabel(stage) {
        if (!stage) return "—";

        return STAGE_KEYS[stage] ? m[STAGE_KEYS[stage]]() : stage;
    }

    function importLabel(item) {
        if (!item.import_id) return m.admin_costs_no_import();

        return item.title ?? item.import_title ?? item.root_slug ?? m.admin_costs_import_label({ id: item.import_id });
    }

    function userLabel(row) {
        if (!row.user_id) return m.admin_costs_unknown_user();

        return row.email || row.display_name || row.user_id;
    }

    function pageHref(page) {
        return page > 1 ? `/admin/costs/?page=${page}` : "/admin/costs/";
    }
</script>

<svelte:head>
    <title>{m.admin_costs_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <div class="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 class="text-xl font-bold">{m.admin_costs_title()}</h1>
    </div>

    <div class="grid gap-2 sm:grid-cols-3">
        <div class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_costs_total_amount()}
            </div>
            <div class="mt-0.5 text-2xl font-bold tabular-nums">{formatUsd(data.totals.amount_usd)}</div>
        </div>
        <div class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_costs_total_entries()}
            </div>
            <div class="mt-0.5 text-2xl font-bold tabular-nums">{formatNumber(data.totals.entries)}</div>
        </div>
        <div class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_costs_unknown_entries()}
            </div>
            <div class="mt-0.5 text-2xl font-bold tabular-nums">{formatNumber(data.totals.unknown_entries)}</div>
        </div>
    </div>

    {#if data.totals.unknown_entries > 0}
        <p
            class="mt-3 rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            role="status"
        >
            {m.admin_costs_unknown_warning({ count: data.totals.unknown_entries })}
        </p>
    {/if}

    {#if data.totals.entries === 0}
        <p class="mt-4 text-sm text-gray-500 italic">{m.admin_costs_empty()}</p>
    {:else}
        <div class="mt-4 grid gap-3 lg:grid-cols-2">
            <section
                class="rounded-sm border border-gray-200 px-3 py-2.5"
                aria-labelledby="admin-costs-daily-title"
            >
                <h2
                    id="admin-costs-daily-title"
                    class="text-sm font-bold"
                >
                    {m.admin_costs_section_daily()}
                </h2>
                <div class="mt-2 overflow-x-auto">
                    <table class="w-full min-w-[320px] border-collapse text-xs">
                        <thead>
                            <tr>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 pl-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_day()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_calls()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-2 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_amount()}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each data.daily as row (row.day)}
                                <tr class="hover:bg-gray-50">
                                    <td class="border-b border-gray-100 py-1.5 pr-3 pl-2 text-gray-700">
                                        {formatDay(row.day)}
                                    </td>
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-3 text-right tabular-nums text-gray-600"
                                    >
                                        {formatNumber(row.entries)}
                                    </td>
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-2 text-right tabular-nums text-gray-800"
                                    >
                                        {formatAmount(row.amount_usd)}
                                    </td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                </div>
            </section>

            <section
                class="rounded-sm border border-gray-200 px-3 py-2.5"
                aria-labelledby="admin-costs-models-title"
            >
                <h2
                    id="admin-costs-models-title"
                    class="text-sm font-bold"
                >
                    {m.admin_costs_section_models()}
                </h2>
                <div class="mt-2 overflow-x-auto">
                    <table class="w-full min-w-[480px] border-collapse text-xs">
                        <thead>
                            <tr>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 pl-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_model()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_calls()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_tokens()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-2 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_amount()}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each data.models as row (`${row.provider}/${row.model}/${row.billing_basis}`)}
                                <tr class="hover:bg-gray-50">
                                    <td class="border-b border-gray-100 py-1.5 pr-3 pl-2 text-gray-700">
                                        <div>{row.provider} / {row.model}</div>
                                        <span
                                            class="mt-0.5 inline-flex items-center rounded-full border border-gray-200 bg-gray-50 px-1.5 py-px text-[10px] text-gray-600"
                                        >
                                            {basisLabel(row.billing_basis)}
                                        </span>
                                    </td>
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-3 text-right tabular-nums text-gray-600"
                                    >
                                        {formatNumber(row.entries)}
                                    </td>
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-3 text-right tabular-nums text-gray-600"
                                    >
                                        {formatNumber(row.input_tokens)} / {formatNumber(row.output_tokens)} / {formatNumber(
                                            row.cached_input_tokens,
                                        )}
                                        {#if row.audio_seconds > 0}
                                            <div>
                                                {m.admin_costs_audio_duration({
                                                    duration: formatTimecode(Math.round(row.audio_seconds)),
                                                })}
                                            </div>
                                        {/if}
                                    </td>
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-2 text-right tabular-nums text-gray-800"
                                    >
                                        {formatAmount(row.amount_usd)}
                                    </td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                </div>
            </section>

            <section
                class="rounded-sm border border-gray-200 px-3 py-2.5"
                aria-labelledby="admin-costs-imports-title"
            >
                <h2
                    id="admin-costs-imports-title"
                    class="text-sm font-bold"
                >
                    {m.admin_costs_section_imports()}
                </h2>
                <div class="mt-2 overflow-x-auto">
                    <table class="w-full min-w-[360px] border-collapse text-xs">
                        <thead>
                            <tr>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 pl-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_import()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_calls()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-2 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_amount()}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each data.imports as row (row.import_id ?? "none")}
                                <tr class="hover:bg-gray-50">
                                    <td class="border-b border-gray-100 py-1.5 pr-3 pl-2 text-gray-700">
                                        {#if row.import_id}
                                            <a
                                                href={`/admin/imports/${row.import_id}/`}
                                                class="text-blue-700 no-underline hover:underline"
                                            >
                                                {importLabel(row)}
                                            </a>
                                        {:else}
                                            {importLabel(row)}
                                        {/if}
                                    </td>
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-3 text-right tabular-nums text-gray-600"
                                    >
                                        {formatNumber(row.entries)}
                                    </td>
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-2 text-right tabular-nums text-gray-800"
                                    >
                                        {formatAmount(row.amount_usd)}
                                    </td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                </div>
            </section>

            <section
                class="rounded-sm border border-gray-200 px-3 py-2.5"
                aria-labelledby="admin-costs-users-title"
            >
                <h2
                    id="admin-costs-users-title"
                    class="text-sm font-bold"
                >
                    {m.admin_costs_section_users()}
                </h2>
                <div class="mt-2 overflow-x-auto">
                    <table class="w-full min-w-[360px] border-collapse text-xs">
                        <thead>
                            <tr>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 pl-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_user()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_calls()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-2 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_amount()}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each data.users as row (row.user_id ?? "none")}
                                <tr class="hover:bg-gray-50">
                                    <td class="border-b border-gray-100 py-1.5 pr-3 pl-2 text-gray-700">
                                        {#if row.user_id}
                                            <a
                                                href={`/admin/users/${row.user_id}/activity`}
                                                class="text-blue-700 no-underline hover:underline"
                                            >
                                                {userLabel(row)}
                                            </a>
                                            {#if row.display_name && row.email}
                                                <div class="text-[10px] text-gray-500">{row.display_name}</div>
                                            {/if}
                                        {:else}
                                            {userLabel(row)}
                                        {/if}
                                    </td>
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-3 text-right tabular-nums text-gray-600"
                                    >
                                        {formatNumber(row.entries)}
                                    </td>
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-2 text-right tabular-nums text-gray-800"
                                    >
                                        {formatAmount(row.amount_usd)}
                                    </td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                </div>
            </section>
        </div>

        <section
            class="mt-3 rounded-sm border border-gray-200 px-3 py-2.5"
            aria-labelledby="admin-costs-lines-title"
        >
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2
                    id="admin-costs-lines-title"
                    class="text-sm font-bold"
                >
                    {m.admin_costs_section_lines()}
                </h2>
                <span class="text-xs text-gray-500">
                    {m.admin_costs_page_info({ page: data.page, total: data.totalPages })}
                </span>
            </div>

            {#if data.lines.length === 0}
                <p class="mt-2 text-sm text-gray-500 italic">{m.admin_costs_empty()}</p>
            {:else}
                <div class="mt-2 overflow-x-auto">
                    <table class="w-full min-w-[1080px] border-collapse text-xs">
                        <thead>
                            <tr>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 pl-2 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_date()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_user()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_origin_operation()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_import_stage()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 text-left text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_model()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-3 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_tokens()}
                                </th>
                                <th
                                    class="border-b border-gray-300 pb-1.5 pr-2 text-right text-[10px] font-bold uppercase tracking-wider text-gray-500"
                                    scope="col"
                                >
                                    {m.admin_costs_column_amount()}
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each data.lines as line (line.id)}
                                <tr class="hover:bg-gray-50">
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-3 pl-2 whitespace-nowrap text-gray-600"
                                    >
                                        {formatDateTime(line.created_at)}
                                    </td>
                                    <td class="border-b border-gray-100 py-1.5 pr-3 text-gray-700">
                                        {#if line.user_id}
                                            {userLabel(line)}
                                            {#if line.display_name && line.email}
                                                <div class="text-[10px] text-gray-500">{line.display_name}</div>
                                            {/if}
                                        {:else}
                                            {userLabel(line)}
                                        {/if}
                                    </td>
                                    <td class="border-b border-gray-100 py-1.5 pr-3 text-gray-700">
                                        <div>{line.origin}</div>
                                        <div class="text-[10px] text-gray-500">{line.operation}</div>
                                    </td>
                                    <td class="border-b border-gray-100 py-1.5 pr-3 text-gray-700">
                                        {#if line.import_id}
                                            <a
                                                href={`/admin/imports/${line.import_id}/`}
                                                class="text-blue-700 no-underline hover:underline"
                                            >
                                                {importLabel(line)}
                                            </a>
                                        {:else}
                                            {importLabel(line)}
                                        {/if}
                                        <div class="text-[10px] text-gray-500">{stageLabel(line.stage)}</div>
                                    </td>
                                    <td class="border-b border-gray-100 py-1.5 pr-3 text-gray-700">
                                        <div>{line.provider} / {line.model}</div>
                                        <span
                                            class="mt-0.5 inline-flex items-center rounded-full border border-gray-200 bg-gray-50 px-1.5 py-px text-[10px] text-gray-600"
                                        >
                                            {basisLabel(line.billing_basis)}
                                        </span>
                                    </td>
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-3 text-right tabular-nums text-gray-600"
                                    >
                                        {formatNumber(line.input_tokens)} / {formatNumber(line.output_tokens)} / {formatNumber(
                                            line.cached_input_tokens,
                                        )}
                                        {#if line.audio_seconds > 0}
                                            <div>
                                                {m.admin_costs_audio_duration({
                                                    duration: formatTimecode(Math.round(line.audio_seconds)),
                                                })}
                                            </div>
                                        {/if}
                                    </td>
                                    <td
                                        class="border-b border-gray-100 py-1.5 pr-2 text-right tabular-nums text-gray-800"
                                    >
                                        {formatAmount(line.amount_usd)}
                                    </td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                </div>

                <nav
                    class="pagination mt-5 flex items-center gap-2 text-sm"
                    aria-label={m.admin_costs_pagination_label()}
                >
                    {#if data.page > 1}
                        <a
                            href={pageHref(1)}
                            class="text-blue-600 no-underline hover:underline"
                        >
                            {m.pagination_first()}
                        </a>
                        <a
                            href={pageHref(data.page - 1)}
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
                        {m.admin_costs_page_info({ page: data.page, total: data.totalPages })}
                    </span>
                    <span class="mx-1 text-gray-300">|</span>
                    {#if data.page < data.totalPages}
                        <a
                            href={pageHref(data.page + 1)}
                            class="text-blue-600 no-underline hover:underline"
                        >
                            {m.pagination_next()}
                        </a>
                        <a
                            href={pageHref(data.totalPages)}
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
    {/if}
</main>
