<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import {
        formatActivityDateOnly,
        formatActivityDuration,
        formatActivityShortDate,
    } from "#lib/shared/activity-format.js";
    import StatsChart from "./_components/StatsChart.svelte";
    import StatsDeciles from "./_components/StatsDeciles.svelte";
    import StatsSection from "./_components/StatsSection.svelte";
    import UsageDailyChart from "./_components/UsageDailyChart.svelte";

    let { data } = $props();

    const locale = $derived(getLocale());
    const integerFormatter = $derived(new Intl.NumberFormat(locale));
    const usdFormatter = $derived(
        new Intl.NumberFormat(locale, {
            style: "currency",
            currency: "USD",
            maximumFractionDigits: 6,
        }),
    );

    function formatCount(value) {
        return value === null || value === undefined ? "—" : String(value);
    }

    function formatNumber(value) {
        return integerFormatter.format(Number(value) || 0);
    }

    function formatPercent(part, total) {
        return total > 0 ? Math.round((part / total) * 100) : 0;
    }

    function formatMs(value) {
        return `${formatNumber(value)} ms`;
    }

    function formatUsd(value) {
        return usdFormatter.format(Number(value) || 0);
    }

    function formatAverageReading(readSeconds, readingSessions) {
        if (!readingSessions) {
            return "—";
        }

        return formatActivityDuration(readSeconds / readingSessions, locale);
    }

    function formatLongDate(day) {
        return new Intl.DateTimeFormat(locale, {
            day: "numeric",
            month: "long",
            year: "numeric",
            timeZone: "UTC",
        }).format(new Date(`${day}T12:00:00Z`));
    }

    const launchDate = $derived(data.launchDate ?? null);
    const launchDateLabel = $derived(launchDate ? formatLongDate(launchDate) : "");
    const launchInPeriod = $derived(Boolean(launchDate && data.daily.some((point) => point.day === launchDate)));

    const dailyPoints = $derived(
        data.daily.map((point) => ({
            day: point.day,
            label: formatActivityShortDate(point.day, locale),
            headerLabel: formatActivityDateOnly(point.day, locale),
            activeUsers: point.activeUsers,
            newUsers: point.newUsers,
            invitationsSent: point.invitationsSent,
        })),
    );

    const searchTotals = $derived(data.search.totals);
    const searchSeries = $derived([
        {
            key: "keywords",
            value: "keywords",
            label: m.stats_search_series_keywords(),
            color: "#1d4ed8",
        },
        {
            key: "semantic",
            value: "semantic",
            label: m.stats_search_series_semantic(),
            color: "#93c5fd",
        },
        {
            key: "filters",
            value: "filters",
            label: m.stats_search_series_filters(),
            color: "#9ca3af",
        },
    ]);
    const searchFilterRows = $derived([
        { key: "authors", label: m.stats_search_filter_authors(), count: searchTotals.filterAuthors },
        { key: "title", label: m.stats_search_filter_title(), count: searchTotals.filterTitle },
        { key: "kind", label: m.stats_search_filter_kind(), count: searchTotals.filterKind },
        { key: "none", label: m.stats_search_filter_none(), count: searchTotals.noMetadataFilter },
    ]);
    const searchResultRows = $derived([
        {
            key: "zero",
            label: m.stats_search_results_zero(),
            count: searchTotals.resultBuckets.zero,
        },
        {
            key: "oneToFive",
            label: m.stats_search_results_1_5(),
            count: searchTotals.resultBuckets.oneToFive,
        },
        {
            key: "sixToTwenty",
            label: m.stats_search_results_6_20(),
            count: searchTotals.resultBuckets.sixToTwenty,
        },
        {
            key: "moreThanTwenty",
            label: m.stats_search_results_more(),
            count: searchTotals.resultBuckets.moreThanTwenty,
        },
    ]);
    const searchScopeNote = $derived(
        m.stats_search_scope_note({
            sources: formatPercent(searchTotals.scopeSources, searchTotals.searches),
            derivatives: formatPercent(searchTotals.scopeDerivatives, searchTotals.searches),
            all: formatPercent(searchTotals.scopeAll, searchTotals.searches),
        }),
    );
    const searchDecileTotalText = $derived(
        `${formatNumber(data.search.deciles.totalActions)} ${m.stats_deciles_unit_search()}`,
    );

    const mcpTotals = $derived(data.mcp.totals);
    const mcpSeries = $derived([
        {
            key: "calls",
            value: "calls",
            label: m.stats_mcp_series_calls(),
            color: "#1d4ed8",
        },
    ]);

    const documentTotals = $derived(data.documents.totals);
    const documentSeries = $derived([
        {
            key: "page",
            value: "page",
            label: m.stats_documents_series_page(),
            color: "#1d4ed8",
        },
        {
            key: "markdown",
            value: "markdown",
            label: m.stats_documents_series_markdown(),
            color: "#93c5fd",
        },
        {
            key: "sourceFile",
            value: "sourceFile",
            label: m.stats_documents_series_source_file(),
            color: "#15803d",
        },
        {
            key: "opds",
            value: "opds",
            label: m.stats_documents_series_opds(),
            color: "#d97706",
        },
    ]);
    const documentAccessDecileTotalText = $derived(
        `${formatNumber(data.documents.deciles.access.totalActions)} ${m.stats_deciles_unit_docs()}`,
    );
    const readingDecileTotalText = $derived(
        formatActivityDuration(data.documents.deciles.reading.totalActions, locale),
    );

    const tocItems = $derived([
        {
            href: "#stats-frequency",
            number: "01",
            tone: "blue",
            label: m.stats_section_frequency(),
        },
        {
            href: "#stats-search",
            number: "02",
            tone: "teal",
            label: m.stats_section_search(),
        },
        {
            href: "#stats-mcp",
            number: "03",
            tone: "violet",
            label: m.stats_section_mcp(),
        },
        {
            href: "#stats-documents",
            number: "04",
            tone: "amber",
            label: m.stats_section_documents(),
        },
    ]);

    const frequencySummary = $derived(
        m.stats_section_frequency_summary({
            accounts: formatCount(data.totals.totalUsers),
            activeToday: formatCount(data.totals.activeUsersToday),
        }),
    );
    const searchSummary = $derived(
        m.stats_section_search_summary({
            searches: formatNumber(searchTotals.searches),
            accounts: formatNumber(searchTotals.activeAccounts),
            percent: formatPercent(searchTotals.zeroResultSearches, searchTotals.searches),
        }),
    );
    const mcpSummary = $derived(
        m.stats_section_mcp_summary({
            calls: formatNumber(mcpTotals.calls),
            accounts: formatNumber(mcpTotals.activeAccounts),
            percent: formatPercent(mcpTotals.successCalls, mcpTotals.calls),
        }),
    );
    const documentsSummary = $derived(
        m.stats_section_documents_summary({
            accesses: formatNumber(documentTotals.accesses),
            accounts: formatNumber(documentTotals.activeAccounts),
            average: formatAverageReading(documentTotals.readSeconds, documentTotals.readingSessions),
        }),
    );
</script>

<svelte:head>
    <title>{m.stats_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
            <h1 class="mb-2 text-xl font-bold">{m.stats_title()}</h1>
            <p class="text-sm text-gray-600">{m.stats_intro()}</p>
        </div>
        <nav
            class="mt-1 flex flex-wrap items-center gap-1.5 text-xs"
            aria-label={m.stats_period_label()}
        >
            <span class="text-gray-500">{m.stats_period_label()}</span>
            {#each data.periods as days (days)}
                <a
                    href={`/stats?days=${days}`}
                    aria-current={data.period === days ? "true" : undefined}
                    class={data.period === days
                        ? "rounded-sm border border-blue-600 bg-blue-600 px-2.5 py-1 font-bold text-white no-underline"
                        : "rounded-sm border border-gray-300 bg-white px-2.5 py-1 font-bold text-gray-900 no-underline hover:bg-gray-50"}
                >
                    {m.stats_period_days({ count: days })}
                </a>
            {/each}
        </nav>
    </div>

    <nav
        class="stats-toc mt-4"
        aria-label={m.stats_toc_label()}
    >
        {#each tocItems as item (item.href)}
            <a
                href={item.href}
                class={`toc-item tone-${item.tone}`}
            >
                <span class="toc-number">{item.number}</span>
                <span>{item.label}</span>
            </a>
        {/each}
    </nav>

    <StatsSection
        anchorId="stats-frequency"
        number="01"
        tone="blue"
        title={m.stats_section_frequency()}
        subtitle={m.stats_section_frequency_subtitle({ days: data.period })}
        summary={frequencySummary}
    >
        {#if launchDate}
            <p class="mb-3 flex flex-wrap items-center gap-2 text-xs text-gray-700">
                <span class="inline-block h-2 w-2 rounded-full bg-amber-600"></span>
                {m.stats_launch_milestone({ date: launchDateLabel })}
            </p>
        {/if}
        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_total_users()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatCount(data.totals.totalUsers)}
                </div>
                <div class="text-[11px] text-gray-400">{m.stats_total_users_hint()}</div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_active_period({ days: data.period })}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatCount(data.totals.activeUsersPeriod)}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_active_today()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatCount(data.totals.activeUsersToday)}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_active_yesterday()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatCount(data.totals.activeUsersYesterday)}
                </div>
            </div>
        </div>

        <section class="mt-3 rounded-sm border border-gray-200 bg-white px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div>
                    <h2 class="text-sm font-bold">{m.stats_daily_title()}</h2>
                    <span class="text-xs text-gray-500">
                        {m.stats_daily_subtitle({ days: data.period })}
                    </span>
                </div>
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-blue-300"></i>
                        {m.stats_series_new_users()}
                    </span>
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-green-700"></i>
                        {m.stats_series_invitations()}
                    </span>
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-0.5 w-3 bg-blue-700"></i>
                        {m.stats_series_active()}
                    </span>
                    {#if launchInPeriod}
                        <span class="inline-flex items-center gap-1.5">
                            <i class="inline-block h-3 w-0 border-l border-dashed border-amber-700"></i>
                            {m.stats_launch_milestone_short()}
                        </span>
                    {/if}
                </div>
            </div>
            <div class="mt-2">
                <StatsChart
                    points={dailyPoints}
                    hasInvitations={true}
                    height={240}
                    {launchDate}
                    ariaLabel={`${m.stats_daily_title()} — ${m.stats_daily_subtitle({ days: data.period })}`}
                />
            </div>
        </section>

        <p class="mt-3 text-xs text-gray-500">{m.stats_history_note()}</p>
        <p class="mt-1 text-[11px] text-gray-400">{m.stats_footnote()}</p>
    </StatsSection>

    <StatsSection
        anchorId="stats-search"
        number="02"
        tone="teal"
        title={m.stats_section_search()}
        subtitle={m.stats_section_search_subtitle({ days: data.period })}
        summary={searchSummary}
    >
        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_search_total({ days: data.period })}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatNumber(searchTotals.searches)}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_active_accounts()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatNumber(searchTotals.activeAccounts)}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_search_zero_results()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatPercent(searchTotals.zeroResultSearches, searchTotals.searches)} %
                </div>
                <div class="text-[11px] text-gray-400">
                    {m.stats_search_count_hint({ count: formatNumber(searchTotals.zeroResultSearches) })}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_search_median_duration()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatMs(searchTotals.medianDurationMs)}
                </div>
                <div class="text-[11px] text-gray-400">
                    {m.stats_search_p95_hint({ ms: formatNumber(searchTotals.p95DurationMs) })}
                </div>
            </div>
        </div>

        <section class="mt-3 rounded-sm border border-gray-200 bg-white px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div>
                    <h3 class="text-sm font-bold">{m.stats_search_daily_title()}</h3>
                    <span class="text-xs text-gray-500">
                        {m.stats_search_daily_subtitle({ days: data.period })}
                    </span>
                </div>
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-blue-700"></i>
                        {m.stats_search_series_keywords()}
                    </span>
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-blue-300"></i>
                        {m.stats_search_series_semantic()}
                    </span>
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-gray-400"></i>
                        {m.stats_search_series_filters()}
                    </span>
                    {#if launchInPeriod}
                        <span class="inline-flex items-center gap-1.5">
                            <i class="inline-block h-3 w-0 border-l border-dashed border-amber-700"></i>
                            {m.stats_launch_milestone_short()}
                        </span>
                    {/if}
                </div>
            </div>
            {#if searchTotals.searches === 0}
                <p class="mt-3 text-sm text-gray-500 italic">{m.stats_search_empty({ days: data.period })}</p>
            {:else}
                <div class="mt-2">
                    <UsageDailyChart
                        points={data.search.daily}
                        series={searchSeries}
                        height={200}
                        {launchDate}
                        ariaLabel={`${m.stats_search_daily_title()} — ${m.stats_search_daily_subtitle({
                            days: data.period,
                        })}`}
                    />
                </div>
            {/if}
        </section>

        <div class="mt-3">
            <StatsDeciles
                title={m.stats_deciles_title()}
                deciles={data.search.deciles}
                metricLabel={m.stats_deciles_metric_search()}
                totalText={searchDecileTotalText}
                unit={m.stats_deciles_unit_search()}
                showRows={true}
            />
        </div>

        <div class="mt-3 grid gap-3 md:grid-cols-2">
            <section class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <h3 class="text-sm font-bold">{m.stats_search_filters_title()}</h3>
                <span class="text-xs text-gray-500">{m.stats_search_filters_subtitle()}</span>
                <div class="mt-3 grid gap-2">
                    {#each searchFilterRows as row (row.key)}
                        <div class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 gap-y-1 text-xs">
                            <span class="text-gray-700">{row.label}</span>
                            <span class="tabular-nums text-gray-500">
                                {formatPercent(row.count, searchTotals.searches)} %
                            </span>
                            <div class="col-span-2 h-1.5 overflow-hidden rounded-sm bg-gray-100">
                                <div
                                    class="h-full rounded-sm bg-blue-700"
                                    style={`width: ${formatPercent(row.count, searchTotals.searches)}%`}
                                ></div>
                            </div>
                        </div>
                    {/each}
                </div>
                <p class="mt-2 text-[11px] text-gray-400">{searchScopeNote}</p>
            </section>

            <section class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <h3 class="text-sm font-bold">{m.stats_search_results_title()}</h3>
                <span class="text-xs text-gray-500">{m.stats_search_results_subtitle({ days: data.period })}</span>
                <div class="mt-3 grid gap-2">
                    {#each searchResultRows as row (row.key)}
                        <div class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2 gap-y-1 text-xs">
                            <span class="text-gray-700">{row.label}</span>
                            <span class="tabular-nums text-gray-500">
                                {formatNumber(row.count)} · {formatPercent(row.count, searchTotals.searches)} %
                            </span>
                            <div class="col-span-2 h-1.5 overflow-hidden rounded-sm bg-gray-100">
                                <div
                                    class="h-full rounded-sm bg-blue-700"
                                    style={`width: ${formatPercent(row.count, searchTotals.searches)}%`}
                                ></div>
                            </div>
                        </div>
                    {/each}
                </div>
            </section>
        </div>
    </StatsSection>

    <StatsSection
        anchorId="stats-mcp"
        number="03"
        tone="violet"
        title={m.stats_section_mcp()}
        subtitle={m.stats_section_mcp_subtitle({ days: data.period })}
        summary={mcpSummary}
    >
        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_mcp_calls({ days: data.period })}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatNumber(mcpTotals.calls)}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_mcp_success_rate()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatPercent(mcpTotals.successCalls, mcpTotals.calls)} %
                </div>
                <div class="text-[11px] text-gray-400">
                    {m.stats_mcp_errors_hint({ count: formatNumber(mcpTotals.errorCalls) })}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_mcp_active_accounts()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatNumber(mcpTotals.activeAccounts)}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_mcp_embedding_cost()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatUsd(mcpTotals.embeddingCostUsd)}
                </div>
            </div>
        </div>

        <section class="mt-3 rounded-sm border border-gray-200 bg-white px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div>
                    <h3 class="text-sm font-bold">{m.stats_mcp_daily_title()}</h3>
                    <span class="text-xs text-gray-500">
                        {m.stats_mcp_daily_subtitle({ days: data.period })}
                    </span>
                </div>
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-blue-700"></i>
                        {m.stats_mcp_series_calls()}
                    </span>
                    {#if launchInPeriod}
                        <span class="inline-flex items-center gap-1.5">
                            <i class="inline-block h-3 w-0 border-l border-dashed border-amber-700"></i>
                            {m.stats_launch_milestone_short()}
                        </span>
                    {/if}
                </div>
            </div>
            {#if mcpTotals.calls === 0}
                <p class="mt-3 text-sm text-gray-500 italic">{m.stats_mcp_empty({ days: data.period })}</p>
            {:else}
                <div class="mt-2">
                    <UsageDailyChart
                        points={data.mcp.daily}
                        series={mcpSeries}
                        height={200}
                        {launchDate}
                        ariaLabel={`${m.stats_mcp_daily_title()} — ${m.stats_mcp_daily_subtitle({
                            days: data.period,
                        })}`}
                    />
                </div>
            {/if}
        </section>

        <div class="mt-3">
            <StatsDeciles
                title={m.stats_deciles_title()}
                deciles={data.mcp.deciles}
                metricLabel={m.stats_deciles_metric_mcp()}
                totalText={`${formatNumber(data.mcp.deciles.totalActions)} ${m.stats_deciles_unit_mcp()}`}
                unit={m.stats_deciles_unit_mcp()}
            />
        </div>

        <div class="mt-3 grid gap-3 md:grid-cols-2">
            <section class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <h3 class="text-sm font-bold">{m.stats_mcp_tools_title()}</h3>
                <span class="text-xs text-gray-500">{m.stats_mcp_tools_subtitle()}</span>
                <div class="mt-2 overflow-x-auto">
                    <table class="w-full text-xs">
                        <thead>
                            <tr class="border-b border-gray-200 text-[10px] uppercase tracking-wider text-gray-500">
                                <th class="py-1.5 pr-3 text-left font-bold">{m.stats_mcp_column_tool()}</th>
                                <th class="py-1.5 pr-3 text-right font-bold">{m.stats_mcp_column_share()}</th>
                                <th class="py-1.5 pr-3 text-right font-bold">{m.stats_mcp_column_calls()}</th>
                                <th class="py-1.5 text-right font-bold">{m.stats_mcp_column_median()}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {#each data.mcp.tools as tool (tool.tool)}
                                <tr class="border-b border-gray-100">
                                    <td class="py-1.5 pr-3">{tool.tool}</td>
                                    <td class="py-1.5 pr-3 text-right tabular-nums text-gray-500">
                                        {formatPercent(tool.calls, mcpTotals.calls)} %
                                    </td>
                                    <td class="py-1.5 pr-3 text-right tabular-nums">
                                        {formatNumber(tool.calls)}
                                    </td>
                                    <td class="py-1.5 text-right tabular-nums text-gray-500">
                                        {formatMs(tool.medianDurationMs)}
                                    </td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                </div>
            </section>

            <section class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <h3 class="text-sm font-bold">{m.stats_mcp_quality_title()}</h3>
                <span class="text-xs text-gray-500">{m.stats_mcp_quality_subtitle({ days: data.period })}</span>
                <div class="mt-2 overflow-x-auto">
                    <table class="w-full text-xs">
                        <thead>
                            <tr class="border-b border-gray-200 text-[10px] uppercase tracking-wider text-gray-500">
                                <th class="py-1.5 pr-3 text-left font-bold">
                                    {m.stats_mcp_quality_column_label()}
                                </th>
                                <th class="py-1.5 text-right font-bold">{m.stats_mcp_quality_column_value()}</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr class="border-b border-gray-100">
                                <td class="py-1.5 pr-3">{m.stats_mcp_success_calls()}</td>
                                <td class="py-1.5 text-right tabular-nums">
                                    {formatNumber(mcpTotals.successCalls)}
                                </td>
                            </tr>
                            <tr class="border-b border-gray-100">
                                <td class="py-1.5 pr-3">{m.stats_mcp_validation_errors()}</td>
                                <td class="py-1.5 text-right tabular-nums">
                                    {formatNumber(mcpTotals.validationErrors)}
                                </td>
                            </tr>
                            <tr class="border-b border-gray-100">
                                <td class="py-1.5 pr-3">{m.stats_mcp_embedding_errors()}</td>
                                <td class="py-1.5 text-right tabular-nums">
                                    {formatNumber(mcpTotals.embeddingErrors)}
                                </td>
                            </tr>
                            <tr class="border-b border-gray-100">
                                <td class="py-1.5 pr-3">{m.stats_mcp_database_errors()}</td>
                                <td class="py-1.5 text-right tabular-nums">
                                    {formatNumber(mcpTotals.databaseErrors)}
                                </td>
                            </tr>
                            <tr class="border-b border-gray-100">
                                <td class="py-1.5 pr-3">{m.stats_mcp_truncated()}</td>
                                <td class="py-1.5 text-right tabular-nums">
                                    {formatNumber(mcpTotals.truncatedCalls)}
                                </td>
                            </tr>
                            <tr class="border-b border-gray-100">
                                <td class="py-1.5 pr-3">{m.stats_mcp_empty_searches()}</td>
                                <td class="py-1.5 text-right tabular-nums">
                                    {formatNumber(mcpTotals.zeroResultSearches)}
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </section>
        </div>
    </StatsSection>

    <StatsSection
        anchorId="stats-documents"
        number="04"
        tone="amber"
        title={m.stats_section_documents()}
        subtitle={m.stats_section_documents_subtitle({ days: data.period })}
        summary={documentsSummary}
    >
        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_documents_accesses({ days: data.period })}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatNumber(documentTotals.accesses)}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_active_accounts()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatNumber(documentTotals.activeAccounts)}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_documents_distinct()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatNumber(documentTotals.distinctDocuments)}
                </div>
                <div class="text-[11px] text-gray-400">
                    {m.stats_documents_coverage_hint({
                        percent: formatPercent(documentTotals.distinctDocuments, documentTotals.corpusDocuments),
                    })}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_documents_downloads()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatNumber(documentTotals.downloads)}
                </div>
            </div>
            <div class="rounded-sm border border-gray-200 bg-white px-3 py-2.5">
                <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                    {m.stats_documents_average_reading()}
                </div>
                <div class="mt-0.5 text-2xl font-bold tabular-nums">
                    {formatAverageReading(documentTotals.readSeconds, documentTotals.readingSessions)}
                </div>
                <div class="text-[11px] text-gray-400">
                    {m.stats_documents_sessions_hint({ count: formatNumber(documentTotals.readingSessions) })}
                </div>
            </div>
        </div>

        <section class="mt-3 rounded-sm border border-gray-200 bg-white px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div>
                    <h3 class="text-sm font-bold">{m.stats_documents_daily_title()}</h3>
                    <span class="text-xs text-gray-500">
                        {m.stats_documents_daily_subtitle({ days: data.period })}
                    </span>
                </div>
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-blue-700"></i>
                        {m.stats_documents_series_page()}
                    </span>
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-blue-300"></i>
                        {m.stats_documents_series_markdown()}
                    </span>
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-green-700"></i>
                        {m.stats_documents_series_source_file()}
                    </span>
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-amber-600"></i>
                        {m.stats_documents_series_opds()}
                    </span>
                    {#if launchInPeriod}
                        <span class="inline-flex items-center gap-1.5">
                            <i class="inline-block h-3 w-0 border-l border-dashed border-amber-700"></i>
                            {m.stats_launch_milestone_short()}
                        </span>
                    {/if}
                </div>
            </div>
            {#if documentTotals.accesses === 0}
                <p class="mt-3 text-sm text-gray-500 italic">{m.stats_documents_empty({ days: data.period })}</p>
            {:else}
                <div class="mt-2">
                    <UsageDailyChart
                        points={data.documents.daily}
                        series={documentSeries}
                        height={200}
                        {launchDate}
                        ariaLabel={`${m.stats_documents_daily_title()} — ${m.stats_documents_daily_subtitle({
                            days: data.period,
                        })}`}
                    />
                </div>
            {/if}
        </section>

        <div class="mt-3 grid gap-3 md:grid-cols-2">
            <StatsDeciles
                title={m.stats_documents_deciles_access_title()}
                deciles={data.documents.deciles.access}
                metricLabel={m.stats_deciles_metric_docs()}
                totalText={documentAccessDecileTotalText}
                unit={m.stats_deciles_unit_docs()}
            />
            <StatsDeciles
                title={m.stats_documents_deciles_reading_title()}
                deciles={data.documents.deciles.reading}
                metricLabel={m.stats_deciles_metric_reading()}
                totalText={readingDecileTotalText}
                unit={m.stats_deciles_unit_reading()}
            />
        </div>

        <section class="mt-3 rounded-sm border border-gray-200 bg-white px-3 py-2.5">
            <h3 class="text-sm font-bold">{m.stats_documents_reading_title()}</h3>
            <div class="mt-2 grid gap-2 sm:grid-cols-3">
                <div>
                    <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                        {m.stats_documents_reading_total()}
                    </div>
                    <div class="mt-0.5 text-lg font-bold tabular-nums">
                        {formatActivityDuration(documentTotals.readSeconds, locale)}
                    </div>
                </div>
                <div>
                    <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                        {m.stats_documents_reading_sessions()}
                    </div>
                    <div class="mt-0.5 text-lg font-bold tabular-nums">
                        {formatNumber(documentTotals.readingSessions)}
                    </div>
                </div>
                <div>
                    <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                        {m.stats_documents_reading_average()}
                    </div>
                    <div class="mt-0.5 text-lg font-bold tabular-nums">
                        {formatAverageReading(documentTotals.readSeconds, documentTotals.readingSessions)}
                    </div>
                </div>
            </div>
            <p class="mt-2 text-[11px] text-gray-400">{m.stats_documents_reading_note()}</p>
        </section>
    </StatsSection>

    <p class="mt-3 text-xs text-gray-500">{m.stats_usage_note()}</p>
</main>

<style>
    .stats-toc {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
        gap: 8px;
    }

    .toc-item {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 7px 10px;
        border: 1px solid #e5e7eb;
        border-top: 3px solid var(--accent);
        border-radius: 4px;
        background: #ffffff;
        color: #374151;
        font-size: 12px;
        font-weight: 600;
        text-decoration: none;
    }

    .toc-item:hover {
        border-color: var(--tint-line);
        border-top-color: var(--accent);
        background: var(--tint);
    }

    .toc-number {
        color: var(--accent);
        font-size: 10px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
    }

    .toc-item.tone-blue {
        --accent: #1d4ed8;
        --tint: #eff6ff;
        --tint-line: #bfdbfe;
    }

    .toc-item.tone-teal {
        --accent: #0f766e;
        --tint: #f0fdfa;
        --tint-line: #99f6e4;
    }

    .toc-item.tone-violet {
        --accent: #6d28d9;
        --tint: #f5f3ff;
        --tint-line: #ddd6fe;
    }

    .toc-item.tone-amber {
        --accent: #b45309;
        --tint: #fffbeb;
        --tint-line: #fde68a;
    }
</style>
