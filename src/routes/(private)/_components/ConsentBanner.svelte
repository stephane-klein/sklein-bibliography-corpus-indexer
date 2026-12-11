<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatDate } from "#lib/shared/format-date.js";

    let { gate, snoozeMinutes } = $props();
    let dismissed = $state(false);

    const nearest = $derived(gate?.nearest ?? null);
    const until = $derived(nearest?.kind === "days" && nearest.until ? formatDate(nearest.until, getLocale()) : null);
    const remaining = $derived(nearest?.kind === "connections" ? nearest.remainingConnections : null);

    function snooze() {
        document.cookie = `consent_banner_snoozed=1; Max-Age=${snoozeMinutes * 60}; Path=/; SameSite=Lax`;
        dismissed = true;
    }
</script>

{#if !dismissed}
    <div class="border-b border-amber-300 bg-amber-50">
        <div class="page px-5 py-2 text-sm text-amber-900">
            <p>
                {#if gate.pendingCount === 1}
                    {m.consent_banner_pending_one()}
                {:else}
                    {m.consent_banner_pending({ count: gate.pendingCount })}
                {/if}
            </p>
            <div class="mt-1 flex flex-wrap items-center gap-2">
                {#if until}
                    <span>{m.consent_banner_until({ date: until })}</span>
                {:else if remaining !== null}
                    <span>{m.consent_banner_connections({ remaining })}</span>
                {/if}
                {#if until || remaining !== null}
                    <span aria-hidden="true">·</span>
                {/if}
                <a
                    href="/consent"
                    class="font-semibold text-amber-900 underline"
                >
                    {m.consent_banner_answer()}
                </a>
                <button
                    type="button"
                    onclick={snooze}
                    class="ml-auto cursor-pointer border-none bg-transparent p-0 text-sm text-amber-900 underline"
                >
                    {m.consent_banner_later()}
                </button>
            </div>
        </div>
    </div>
{/if}
