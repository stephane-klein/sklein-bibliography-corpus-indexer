<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatActivityDuration } from "#lib/shared/activity-format.js";
    import ActivityAccountBars from "./_components/ActivityAccountBars.svelte";
    import ActivityDailyBars from "./_components/ActivityDailyBars.svelte";
    import ActivityDurationChart from "./_components/ActivityDurationChart.svelte";
    import ActivityHourHeatmap from "./_components/ActivityHourHeatmap.svelte";
    import ActivityInvitationBars from "./_components/ActivityInvitationBars.svelte";

    let { data } = $props();

    const locale = $derived(getLocale());
    const shared = $derived(data.coverage.precise + data.coverage.daily);
    const averageVisits = $derived(
        new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(data.frequency.averageVisits),
    );
    const invitationsPercent = $derived(
        data.invitations.sent > 0 ? Math.round((data.invitations.accepted / data.invitations.sent) * 100) : 0,
    );
    const accountsPercent = $derived(
        data.accounts.created > 0 ? Math.round((data.accounts.invited / data.accounts.created) * 100) : 0,
    );

    function coveragePercent(part) {
        return data.coverage.total > 0 ? (part / data.coverage.total) * 100 : 0;
    }

    function sharedPercent(count) {
        return shared > 0 ? Math.round((count / shared) * 100) : 0;
    }

    function frequencyPercent(count) {
        return data.frequency.activeUsers > 0 ? Math.round((count / data.frequency.activeUsers) * 100) : 0;
    }
</script>

<svelte:head>
    <title>{m.admin_activity_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <div class="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
        <h1 class="text-xl font-bold">{m.admin_activity_title()}</h1>
        <nav
            class="flex flex-wrap items-baseline gap-2 text-xs"
            aria-label={m.admin_activity_period_label()}
        >
            <span class="text-gray-500">{m.admin_activity_period_label()}</span>
            {#each data.periods as days (days)}
                <a
                    href={`/admin/activity?days=${days}`}
                    aria-current={data.period === days ? "true" : undefined}
                    class={data.period === days
                        ? "font-semibold text-gray-900 no-underline"
                        : "text-blue-600 no-underline hover:underline"}
                >
                    {m.admin_activity_period_days({ count: days })}
                </a>
            {/each}
        </nav>
    </div>

    <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_activity_kpi_active_today()}
            </div>
            <div class="mt-0.5 text-2xl font-bold tabular-nums">{data.active.today}</div>
            <div class="text-[11px] text-gray-400">
                {m.admin_activity_kpi_shared_note({ count: shared })}
            </div>
        </div>
        <div class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_activity_kpi_active_week()}
            </div>
            <div class="mt-0.5 text-2xl font-bold tabular-nums">{data.active.week}</div>
            <div class="text-[11px] text-gray-400">
                {m.admin_activity_kpi_shared_percent_note({ percent: sharedPercent(data.active.week) })}
            </div>
        </div>
        <div class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_activity_kpi_median_visit()}
            </div>
            <div class="mt-0.5 text-2xl font-bold tabular-nums">
                {formatActivityDuration(data.visits.medianSeconds, locale)}
            </div>
            <div class="text-[11px] text-gray-400">
                {m.admin_activity_kpi_precise_note({ count: data.coverage.precise })}
            </div>
        </div>
        <div class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.admin_activity_kpi_total_presence()}
            </div>
            <div class="mt-0.5 text-2xl font-bold tabular-nums">
                {formatActivityDuration(data.visits.totalSeconds, locale)}
            </div>
            <div class="text-[11px] text-gray-400">
                {m.admin_activity_kpi_precise_note({ count: data.coverage.precise })}
            </div>
        </div>
    </div>

    <section class="mt-3 rounded-sm border border-gray-200 px-3 py-2.5">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 class="text-sm font-bold">{m.admin_activity_coverage_title()}</h2>
            <span class="text-xs text-gray-500">
                {m.admin_activity_coverage_summary({ shared, total: data.coverage.total })}
            </span>
        </div>
        <div class="mt-2.5 flex h-2.5 overflow-hidden rounded-sm bg-gray-100">
            <span style={`width: ${coveragePercent(data.coverage.precise)}%; background: #2563eb`}></span>
            <span style={`width: ${coveragePercent(data.coverage.daily)}%; background: #93c5fd`}></span>
            <span style={`width: ${coveragePercent(data.coverage.none)}%; background: #e5e7eb`}></span>
        </div>
        <div class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-600">
            <span class="inline-flex items-center gap-1.5">
                <i class="inline-block h-2 w-2 rounded-full bg-blue-600"></i>
                {m.admin_activity_legend_precise({ count: data.coverage.precise })}
            </span>
            <span class="inline-flex items-center gap-1.5">
                <i class="inline-block h-2 w-2 rounded-full bg-blue-300"></i>
                {m.admin_activity_legend_daily({ count: data.coverage.daily })}
            </span>
            <span class="inline-flex items-center gap-1.5">
                <i class="inline-block h-2 w-2 rounded-full bg-gray-300"></i>
                {m.admin_activity_legend_none({ count: data.coverage.none })}
            </span>
        </div>
        <p class="mt-1 text-[11px] text-gray-400">{m.admin_activity_coverage_note()}</p>
    </section>

    <div class="mt-3 grid gap-3 lg:grid-cols-2">
        <section class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 class="text-sm font-bold">{m.admin_activity_heatmap_title()}</h2>
                <span class="text-xs text-gray-500">
                    {m.admin_activity_heatmap_subtitle({
                        days: data.period,
                        count: data.coverage.precise,
                    })}
                </span>
            </div>

            {#if data.hourHeatmap.length === 0}
                <p class="mt-3 text-sm text-gray-500 italic">{m.admin_activity_no_heatmap()}</p>
            {:else}
                <div class="mt-2">
                    <ActivityHourHeatmap cells={data.hourHeatmap} />
                </div>
            {/if}
            <p class="mt-1.5 text-[11px] text-gray-400">{m.admin_activity_heatmap_note()}</p>
        </section>

        <section class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 class="text-sm font-bold">{m.admin_activity_daily_title()}</h2>
                <span class="text-xs text-gray-500">{m.admin_activity_daily_subtitle()}</span>
            </div>

            <div class="mt-2">
                <ActivityDailyBars
                    days={data.dailyActive}
                    today={data.today}
                />
            </div>
            <p class="mt-1.5 text-[11px] text-gray-400">{m.admin_activity_daily_note()}</p>
        </section>
    </div>

    <div class="mt-3 grid gap-3 lg:grid-cols-2">
        <section class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 class="text-sm font-bold">{m.admin_activity_distribution_title()}</h2>
                <span class="text-xs text-gray-500">{m.admin_activity_distribution_note()}</span>
            </div>
            <div class="mt-2">
                <ActivityDurationChart
                    distribution={data.distribution}
                    totalVisits={data.visits.count}
                />
            </div>
        </section>

        <section class="rounded-sm border border-gray-200 px-3 py-2.5">
            <h2 class="text-sm font-bold">{m.admin_activity_frequency_title()}</h2>
            {#if data.frequency.activeUsers === 0}
                <p class="mt-2 text-sm text-gray-500 italic">{m.admin_activity_frequency_empty()}</p>
            {:else}
                <p class="mt-2 text-sm text-gray-700">
                    {m.admin_activity_frequency_average({ value: averageVisits })}
                </p>
                <p class="mt-1.5 text-xs text-gray-500">
                    {m.admin_activity_frequency_one({
                        count: data.frequency.oneVisitUsers,
                        percent: frequencyPercent(data.frequency.oneVisitUsers),
                    })}
                </p>
                <p class="mt-1 text-xs text-gray-500">
                    {m.admin_activity_frequency_three({
                        count: data.frequency.threePlusUsers,
                        percent: frequencyPercent(data.frequency.threePlusUsers),
                    })}
                </p>
            {/if}
            <p class="mt-2 text-[11px] text-gray-400">
                {m.admin_activity_frequency_accounts({ count: data.frequency.activeUsers })}
            </p>
        </section>
    </div>

    <div class="mt-3 grid gap-3 lg:grid-cols-2">
        <section class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 class="text-sm font-bold">{m.admin_activity_invitations_title()}</h2>
                <span class="text-xs text-gray-500">
                    {m.admin_activity_period_days({ count: data.period })}
                </span>
            </div>
            <div class="mt-1.5 text-xs text-gray-500">
                <strong class="text-sm font-bold text-gray-900 tabular-nums">
                    {data.invitations.sent}
                </strong>
                {m.admin_activity_invitations_sent_label()}
                <span class="mx-1 text-gray-300">·</span>
                <strong class="text-sm font-bold text-gray-900 tabular-nums">
                    {data.invitations.accepted}
                </strong>
                {m.admin_activity_invitations_accepted_label()}
                <span class="text-gray-400">({invitationsPercent} %)</span>
            </div>
            <div class="mt-2">
                <ActivityInvitationBars days={data.invitations.daily} />
            </div>
            <p class="mt-1.5 text-[11px] text-gray-400">{m.admin_activity_invitations_note()}</p>
        </section>

        <section class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 class="text-sm font-bold">{m.admin_activity_accounts_title()}</h2>
                <span class="text-xs text-gray-500">
                    {m.admin_activity_period_days({ count: data.period })}
                </span>
            </div>
            <div class="mt-1.5 text-xs text-gray-500">
                <strong class="text-sm font-bold text-gray-900 tabular-nums">
                    {data.accounts.created}
                </strong>
                {m.admin_activity_accounts_created_label()}
                <span class="mx-1 text-gray-300">·</span>
                <strong class="text-sm font-bold text-gray-900 tabular-nums">
                    {data.accounts.invited}
                </strong>
                {m.admin_activity_accounts_via_invitation()}
                <span class="text-gray-400">({accountsPercent} %)</span>
            </div>
            <div class="mt-2">
                <ActivityAccountBars days={data.accounts.daily} />
            </div>
            <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-600">
                <span class="inline-flex items-center gap-1.5">
                    <i class="inline-block h-2 w-2 rounded-sm bg-blue-600"></i>
                    {m.admin_activity_accounts_via_invitation()}
                </span>
                <span class="inline-flex items-center gap-1.5">
                    <i class="inline-block h-2 w-2 rounded-sm bg-blue-300"></i>
                    {m.admin_activity_accounts_other_origin()}
                </span>
            </div>
        </section>
    </div>
</main>
