<script>
    import { m } from "#lib/paraglide/messages.js";
    import { formatActivityHourNumber } from "#lib/shared/activity-format.js";

    let { slots } = $props();
</script>

{#if slots.length > 0}
    <div class="mt-2 flex flex-wrap items-center gap-1.5">
        <span class="text-[11px] font-semibold text-gray-500">{m.activity_habitual_slots_label()}</span>
        {#each slots as slot (`${slot.fromHour}-${slot.toHour}`)}
            <span class="inline-flex items-center rounded-full bg-blue-50 px-2 py-0.5 text-[11px] text-blue-800">
                {m.activity_hour_range({
                    from: formatActivityHourNumber(slot.fromHour),
                    to: formatActivityHourNumber(slot.toHour),
                })}
                <span class="ml-1 text-blue-600">· {m.activity_habitual_days({ count: slot.days })}</span>
            </span>
        {/each}
    </div>
{/if}
