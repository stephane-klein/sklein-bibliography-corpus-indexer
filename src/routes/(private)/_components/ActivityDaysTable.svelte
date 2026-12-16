<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatActivityDateOnly } from "#lib/shared/activity-format.js";

    let { days } = $props();

    const locale = $derived(getLocale());
</script>

<div class="overflow-x-auto">
    <table class="w-full border-collapse text-left text-sm">
        <thead>
            <tr class="border-b border-gray-300 text-[10px] uppercase tracking-wider text-gray-500">
                <th class="py-1.5 pr-3 font-bold">{m.activity_column_day()}</th>
                <th class="py-1.5 text-right font-bold">{m.activity_column_visit_count()}</th>
            </tr>
        </thead>
        <tbody>
            {#each days as day (day.day)}
                <tr class="border-b border-gray-100">
                    <td class="py-1.5 pr-3 whitespace-nowrap">{formatActivityDateOnly(day.day, locale)}</td>
                    <td class="py-1.5 text-right tabular-nums">{day.visitCount}</td>
                </tr>
            {/each}
        </tbody>
    </table>
</div>
