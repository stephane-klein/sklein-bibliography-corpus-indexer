<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatActivityDateOnly, formatActivityShortDate } from "#lib/shared/activity-format.js";
    import StatsChart from "./_components/StatsChart.svelte";

    let { data } = $props();

    const locale = $derived(getLocale());

    function formatMonth(monthStart, options = { month: "short" }) {
        return new Intl.DateTimeFormat(locale, {
            ...options,
            timeZone: "UTC",
        }).format(new Date(`${monthStart}T12:00:00Z`));
    }

    function formatCount(value) {
        return value === null || value === undefined ? "—" : String(value);
    }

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

    const weeklyPoints = $derived(
        data.weekly.map((point) => ({
            day: point.weekStart,
            label: formatActivityShortDate(point.weekStart, locale),
            headerLabel: formatActivityDateOnly(point.weekStart, locale),
            activeUsers: point.activeUsers,
            newUsers: point.newUsers,
        })),
    );

    const monthlyPoints = $derived(
        data.monthly.map((point) => ({
            day: point.monthStart,
            label: formatMonth(point.monthStart),
            headerLabel: formatMonth(point.monthStart, { month: "long", year: "numeric" }),
            activeUsers: point.activeUsers,
            newUsers: point.newUsers,
        })),
    );
</script>

<svelte:head>
    <title>{m.stats_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <h1 class="mb-2 text-xl font-bold">{m.stats_title()}</h1>
    <p class="text-sm text-gray-600">{m.stats_intro()}</p>

    <div class="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.stats_total_users()}
            </div>
            <div class="mt-0.5 text-2xl font-bold tabular-nums">
                {formatCount(data.totals.totalUsers)}
            </div>
        </div>
        <div class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.stats_active_today()}
            </div>
            <div class="mt-0.5 text-2xl font-bold tabular-nums">
                {formatCount(data.totals.activeUsersToday)}
            </div>
        </div>
        <div class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.stats_active_30d()}
            </div>
            <div class="mt-0.5 text-2xl font-bold tabular-nums">
                {formatCount(data.totals.activeUsers30d)}
            </div>
        </div>
        <div class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                {m.stats_active_yesterday()}
            </div>
            <div class="mt-0.5 text-2xl font-bold tabular-nums">
                {formatCount(data.totals.activeUsersYesterday)}
            </div>
        </div>
    </div>

    <section class="mt-3 rounded-sm border border-gray-200 px-3 py-2.5">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <div>
                <h2 class="text-sm font-bold">{m.stats_daily_title()}</h2>
                <span class="text-xs text-gray-500">
                    {m.stats_daily_subtitle()}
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
            </div>
        </div>
        <div class="mt-2">
            <StatsChart
                points={dailyPoints}
                hasInvitations={true}
                height={240}
                ariaLabel={`${m.stats_daily_title()} — ${m.stats_daily_subtitle()}`}
            />
        </div>
    </section>

    <div class="mt-3 grid gap-3 md:grid-cols-2">
        <section class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div>
                    <h2 class="text-sm font-bold">{m.stats_weekly_title()}</h2>
                    <span class="text-xs text-gray-500">
                        {m.stats_weekly_subtitle()}
                    </span>
                </div>
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-blue-300"></i>
                        {m.stats_legend_new_users_short()}
                    </span>
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-0.5 w-3 bg-blue-700"></i>
                        {m.stats_legend_active_short()}
                    </span>
                </div>
            </div>
            <div class="mt-2">
                <StatsChart
                    points={weeklyPoints}
                    height={200}
                    ariaLabel={`${m.stats_weekly_title()} — ${m.stats_weekly_subtitle()}`}
                />
            </div>
        </section>

        <section class="rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <div>
                    <h2 class="text-sm font-bold">{m.stats_monthly_title()}</h2>
                    <span class="text-xs text-gray-500">
                        {m.stats_monthly_subtitle()}
                    </span>
                </div>
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-2 w-2 rounded-sm bg-blue-300"></i>
                        {m.stats_legend_new_users_short()}
                    </span>
                    <span class="inline-flex items-center gap-1.5">
                        <i class="inline-block h-0.5 w-3 bg-blue-700"></i>
                        {m.stats_legend_active_short()}
                    </span>
                </div>
            </div>
            <div class="mt-2">
                <StatsChart
                    points={monthlyPoints}
                    height={200}
                    ariaLabel={`${m.stats_monthly_title()} — ${m.stats_monthly_subtitle()}`}
                />
            </div>
        </section>
    </div>

    <p class="mt-3 text-xs text-gray-500">{m.stats_history_note()}</p>
    <p class="mt-1 text-[11px] text-gray-400">{m.stats_footnote()}</p>
</main>
