<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatActivityDay, formatActivityDuration, formatActivityTime } from "#lib/shared/activity-format.js";

    let { visits } = $props();

    const locale = $derived(getLocale());
</script>

<div class="overflow-x-auto">
    <table class="w-full border-collapse text-left text-sm">
        <thead>
            <tr class="border-b border-gray-300 text-[10px] uppercase tracking-wider text-gray-500">
                <th class="py-1.5 pr-3 font-bold">{m.activity_column_date()}</th>
                <th class="py-1.5 pr-3 font-bold">{m.activity_column_time_range()}</th>
                <th class="py-1.5 text-right font-bold">{m.activity_column_duration()}</th>
            </tr>
        </thead>
        <tbody>
            {#each visits as visit (visit.startedAt)}
                <tr class="border-b border-gray-100">
                    <td class="py-1.5 pr-3 whitespace-nowrap">{formatActivityDay(visit.startedAt, locale)}</td>
                    <td class="py-1.5 pr-3 whitespace-nowrap tabular-nums">
                        {formatActivityTime(visit.startedAt, locale)} → {formatActivityTime(visit.lastSeenAt, locale)}
                    </td>
                    <td class="py-1.5 text-right whitespace-nowrap tabular-nums">
                        {formatActivityDuration(visit.durationSeconds, locale)}
                    </td>
                </tr>
            {/each}
        </tbody>
    </table>
</div>
