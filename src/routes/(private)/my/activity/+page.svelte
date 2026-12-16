<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatDate } from "#lib/shared/format-date.js";
    import { formatActivityDateOnly } from "#lib/shared/activity-format.js";
    import ActivityDaysTable from "../../_components/ActivityDaysTable.svelte";
    import ActivityHabitualSlots from "../../_components/ActivityHabitualSlots.svelte";
    import ActivityPresenceStrip from "../../_components/ActivityPresenceStrip.svelte";
    import ActivityVisitsTable from "../../_components/ActivityVisitsTable.svelte";

    let { data } = $props();

    const locale = $derived(getLocale());

    function levelLabel() {
        if (data.consent.value === "precise") return m.activity_level_precise();
        if (data.consent.value === "daily") return m.activity_level_daily();
        return m.activity_level_none();
    }

    function lowerFirst(text) {
        if (!text) return text;
        return text.slice(0, 1).toLocaleLowerCase(locale) + text.slice(1);
    }

    function consentTitle() {
        if (!data.consent.answeredAt) return m.my_activity_consent_no_answer_title();

        return m.my_activity_consent_title({ level: lowerFirst(levelLabel()) });
    }

    function retentionText() {
        if (data.consent.value === "precise") return m.my_activity_retention_precise();
        if (data.consent.value === "daily") return m.my_activity_retention_daily();
        return m.my_activity_retention_none();
    }
</script>

<svelte:head>
    <title>{m.my_activity_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <h1 class="mb-2 text-xl font-bold">{m.my_activity_title()}</h1>
    <p class="text-sm text-gray-600">{m.my_activity_intro()}</p>

    <section class="mt-4 rounded-sm border border-gray-200 px-3 py-2.5">
        <h2 class="text-sm font-bold">{consentTitle()}</h2>
        {#if data.consent.answeredAt}
            <p class="mt-1 text-xs font-medium text-blue-900">
                {m.my_activity_consent_chosen_on({
                    date: formatDate(data.consent.answeredAt, locale),
                })}
            </p>
            <p class="mt-1.5 text-xs text-gray-600">
                {retentionText()}
                {m.my_activity_change_config_before()}<a
                    href="/my/consents"
                    class="text-blue-600 no-underline hover:underline"
                >
                    {m.my_activity_consents_link()}
                </a>{m.my_activity_change_config_after()}
            </p>
        {:else}
            <p class="mt-1.5 text-xs text-gray-600">
                {m.activity_consent_not_answered()}
                {m.my_activity_answer_config_before()}<a
                    href="/my/consents"
                    class="text-blue-600 no-underline hover:underline"
                >
                    {m.my_activity_consents_link()}
                </a>{m.my_activity_change_config_after()}
            </p>
        {/if}
    </section>

    <div class="mt-3 grid gap-3 md:grid-cols-2">
        <section class="rounded-sm border border-gray-200 px-3 py-2.5">
            <h2 class="text-sm font-bold">{m.my_activity_recorded_title()}</h2>
            <ul class="mt-2 m-0 flex list-none flex-col gap-1 p-0 text-xs text-gray-700">
                <li class="flex gap-1.5">
                    <span class="font-bold text-green-700">✓</span>{m.my_activity_recorded_visits()}
                </li>
                <li class="flex gap-1.5">
                    <span class="font-bold text-green-700">✓</span>{m.my_activity_recorded_presence()}
                </li>
                <li class="flex gap-1.5">
                    <span class="font-bold text-green-700">✓</span>{m.my_activity_recorded_days()}
                </li>
                <li class="flex gap-1.5">
                    <span class="font-bold text-green-700">✓</span>{m.my_activity_recorded_consent()}
                </li>
            </ul>
        </section>
        <section class="rounded-sm border border-gray-200 px-3 py-2.5">
            <h2 class="text-sm font-bold">{m.my_activity_not_recorded_title()}</h2>
            <ul class="mt-2 m-0 flex list-none flex-col gap-1 p-0 text-xs text-gray-700">
                <li class="flex gap-1.5">
                    <span class="font-bold text-red-700">×</span>{m.my_activity_not_recorded_ip()}
                </li>
                <li class="flex gap-1.5">
                    <span class="font-bold text-red-700">×</span>{m.my_activity_not_recorded_pages()}
                </li>
                <li class="flex gap-1.5">
                    <span class="font-bold text-red-700">×</span>{m.my_activity_not_recorded_device()}
                </li>
                <li class="flex gap-1.5">
                    <span class="font-bold text-red-700">×</span>{m.my_activity_not_recorded_replay()}
                </li>
            </ul>
            <p class="mt-2 text-[11px] text-gray-400">
                {m.my_activity_privacy_before()}<a
                    href="/privacy/"
                    class="text-blue-600 no-underline hover:underline"
                >
                    {m.my_activity_privacy_link()}
                </a>{m.my_activity_privacy_after()}
            </p>
        </section>
    </div>

    {#if data.consent.value === "none"}
        <div class="mt-4 rounded-sm border border-dashed border-gray-300 px-4 py-6 text-center">
            <h2 class="text-sm font-bold">{m.my_activity_empty_title()}</h2>
            <p class="mx-auto mt-1 max-w-md text-sm text-gray-600">{m.my_activity_empty_text()}</p>
            <p class="mx-auto mt-2 max-w-md text-xs text-gray-400">{m.activity_technical_note()}</p>
        </div>
    {:else if data.consent.value === "daily"}
        <section class="mt-4 rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 class="text-sm font-bold">{m.activity_days_title()}</h2>
                <span class="text-xs text-gray-500">{m.my_activity_period()}</span>
            </div>
            {#if data.days.length === 0}
                <p class="mt-2 text-sm text-gray-500 italic">{m.activity_no_days()}</p>
            {:else}
                <div class="mt-2">
                    <ActivityDaysTable days={data.days} />
                </div>
            {/if}
            <p class="mt-2 text-[11px] text-gray-400">{m.activity_days_note()}</p>
        </section>
    {:else}
        <div class="mt-4 grid gap-3 md:grid-cols-2">
            <section class="rounded-sm border border-gray-200 px-3 py-2.5">
                <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h2 class="text-sm font-bold">{m.activity_presence_title()}</h2>
                    <span class="text-xs text-gray-500">{m.activity_presence_subtitle()}</span>
                </div>
                <div class="mt-2">
                    <ActivityPresenceStrip days={data.presenceDays} />
                </div>
                <ActivityHabitualSlots slots={data.habitualSlots} />
                <p class="mt-2 text-[11px] text-gray-400">{m.activity_presence_note()}</p>
            </section>

            <section class="rounded-sm border border-gray-200 px-3 py-2.5">
                <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h2 class="text-sm font-bold">{m.activity_visits_title()}</h2>
                    <span class="text-xs text-gray-500">{m.my_activity_period()}</span>
                </div>
                {#if data.visits.length === 0}
                    <p class="mt-2 text-sm text-gray-500 italic">{m.activity_no_visits()}</p>
                {:else}
                    <div class="mt-2">
                        <ActivityVisitsTable visits={data.visits} />
                    </div>
                {/if}
                <p class="mt-2 text-[11px] text-gray-400">{m.activity_duration_estimated_note()}</p>
            </section>
        </div>
    {/if}

    <section class="mt-4 rounded-sm border border-gray-200 px-3 py-2.5">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 class="text-sm font-bold">{m.my_activity_admin_views_title()}</h2>
            <span class="text-xs text-gray-500">
                {m.my_activity_admin_views_total({ count: data.adminViews.total })}
            </span>
        </div>
        {#if data.adminViews.rows.length === 0}
            <p class="mt-2 text-sm text-gray-500 italic">{m.my_activity_admin_views_empty()}</p>
        {:else}
            <div class="mt-2 overflow-x-auto">
                <table class="w-full border-collapse text-left text-sm">
                    <thead>
                        <tr class="border-b border-gray-300 text-[10px] uppercase tracking-wider text-gray-500">
                            <th class="py-1.5 pr-3 font-bold">{m.my_activity_admin_views_column_date()}</th>
                            <th class="py-1.5 pr-3 font-bold">{m.my_activity_admin_views_column_admin()}</th>
                            <th class="py-1.5 text-right font-bold">{m.my_activity_admin_views_column_count()}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each data.adminViews.rows as view (`${view.viewedOn}-${view.adminEmail}`)}
                            <tr class="border-b border-gray-100">
                                <td class="py-1.5 pr-3 whitespace-nowrap">
                                    {formatActivityDateOnly(view.viewedOn, locale)}
                                </td>
                                <td
                                    class="py-1.5 pr-3"
                                    title={view.adminEmail}
                                >
                                    {view.adminName}
                                </td>
                                <td class="py-1.5 text-right tabular-nums">{view.viewCount}</td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>
        {/if}
        <p class="mt-2 text-[11px] text-gray-400">{m.my_activity_admin_views_note()}</p>
    </section>
</main>
