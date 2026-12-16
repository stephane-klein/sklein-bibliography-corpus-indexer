<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatActivityDateOnly } from "#lib/shared/activity-format.js";

    let { days } = $props();

    const axisHours = [0, 6, 12, 18, 24];
    const locale = $derived(getLocale());
    const hasPresence = $derived(days.some((day) => day.segments.length > 0));
</script>

{#if !hasPresence}
    <p class="text-sm text-gray-500 italic">{m.activity_no_presence()}</p>
{:else}
    <div class="mt-2 flex justify-between pl-[74px] pr-1 text-[10px] text-gray-400">
        {#each axisHours as hour (hour)}
            <span>{m.activity_hour_label({ hour })}</span>
        {/each}
    </div>
    <div class="mt-1 flex flex-col gap-1">
        {#each days as day (day.day)}
            <div class="grid grid-cols-[68px_minmax(0,1fr)] items-center gap-1.5">
                <span class="whitespace-nowrap text-[11px] text-gray-500">
                    {formatActivityDateOnly(day.day, locale)}
                </span>
                <span
                    class="relative block h-2.5 overflow-hidden rounded-sm bg-gray-100"
                    aria-hidden="true"
                >
                    {#each day.segments as segment (`${segment.from}-${segment.to}`)}
                        <span
                            class="absolute top-0 bottom-0 block rounded-sm bg-blue-500"
                            style={`left: ${(segment.from / 1440) * 100}%; width: ${((segment.to - segment.from) / 1440) * 100}%`}
                        ></span>
                    {/each}
                </span>
            </div>
        {/each}
    </div>
{/if}
