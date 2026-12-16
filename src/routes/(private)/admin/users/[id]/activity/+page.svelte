<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatDate } from "#lib/shared/format-date.js";
    import ActivityDaysTable from "../../../../_components/ActivityDaysTable.svelte";
    import ActivityHabitualSlots from "../../../../_components/ActivityHabitualSlots.svelte";
    import ActivityPresenceStrip from "../../../../_components/ActivityPresenceStrip.svelte";
    import ActivityVisitsTable from "../../../../_components/ActivityVisitsTable.svelte";

    let { data } = $props();

    const locale = $derived(getLocale());

    function accountInitials(name, email) {
        const parts = String(name ?? "")
            .trim()
            .split(/\s+/)
            .filter((part) => part.length > 0);

        if (parts.length === 0) {
            return String(email ?? "?")
                .slice(0, 1)
                .toUpperCase();
        }

        return parts
            .slice(0, 2)
            .map((part) => part.slice(0, 1).toUpperCase())
            .join("");
    }

    function consentLevel(value) {
        if (value === "precise") return m.activity_level_precise();
        if (value === "daily") return m.activity_level_daily();
        return m.activity_level_none();
    }

    function sharingText() {
        if (data.consent.value === "precise") return m.admin_user_activity_proof_sharing_precise();
        if (data.consent.value === "daily") return m.admin_user_activity_proof_sharing_daily();
        return m.admin_user_activity_proof_sharing_none();
    }

    function proofText() {
        if (!data.consent.answeredAt) return m.admin_user_activity_proof_no_answer();

        return m.admin_user_activity_proof_answer({
            version: data.consent.version,
            date: formatDate(data.consent.answeredAt, locale),
        });
    }
</script>

<svelte:head>
    <title>{m.admin_user_activity_title({ email: data.target.email })} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <p class="mb-3 text-xs">
        <a
            href="/admin/users"
            class="text-blue-600 no-underline hover:underline"
        >
            ← {m.admin_user_activity_back()}
        </a>
    </p>

    <h1 class="mb-3 text-xl font-bold">{m.admin_user_activity_title({ email: data.target.email })}</h1>
    <div class="flex flex-wrap items-center gap-2">
        <span
            class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-800"
        >
            {accountInitials(data.target.display_name, data.target.email)}
        </span>
        <span class="text-sm font-semibold text-gray-900">{data.target.display_name}</span>
        <span
            class="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-1.5 py-px text-[10px] text-gray-600"
        >
            <span
                class={`inline-block h-1.5 w-1.5 rounded-full ${
                    data.target.is_active ? "bg-green-600" : "bg-gray-400"
                }`}
            ></span>
            {data.target.is_active ? m.admin_user_activity_account_active() : m.admin_user_activity_account_inactive()}
        </span>
        <span
            class="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-1.5 py-px text-[10px] font-semibold text-blue-700"
        >
            {data.target.is_admin ? m.admin_users_role_admin() : m.admin_users_role_user()}
        </span>
        <span class="text-gray-300">·</span>
        <span class="text-xs text-gray-400">
            {m.admin_user_activity_created_on({ date: formatDate(data.target.created_at, locale) })}
        </span>
    </div>

    <details class="mt-3 rounded-sm border border-gray-200 px-2.5 py-2">
        <summary class="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
            <span class="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                <strong class="text-xs font-semibold text-gray-900">
                    {m.admin_user_activity_consent_summary({ level: consentLevel(data.consent.value) })}
                </strong>
                <span class="text-[11px] text-gray-500">
                    ·
                    {#if data.consent.answeredAt}
                        {m.activity_consent_answered_on({
                            date: formatDate(data.consent.answeredAt, locale),
                        })}
                    {:else}
                        {m.admin_user_activity_consent_no_answer()}
                    {/if}
                </span>
            </span>
            <span class="shrink-0 text-[11px] text-gray-500">
                <span class="proof-closed">{m.admin_user_activity_proof_show()} ▾</span>
                <span class="proof-open">{m.admin_user_activity_proof_hide()} ▴</span>
            </span>
        </summary>
        <div class="mt-2 border-l-2 border-blue-200 bg-gray-50 px-2.5 py-2 text-xs text-gray-600">
            <p>
                <strong class="text-gray-800">{m.admin_user_activity_proof_sharing_label()}</strong>
                {sharingText()}
            </p>
            <p class="mt-1">{proofText()}</p>
        </div>
    </details>

    {#if data.consent.value === "none"}
        <div class="mt-5 rounded-sm border border-dashed border-gray-300 px-4 py-6 text-center">
            <h2 class="text-sm font-bold">{m.admin_user_activity_not_shared_title()}</h2>
            <p class="mx-auto mt-1 max-w-md text-sm text-gray-600">
                {m.admin_user_activity_not_shared_text()}
            </p>
            <p class="mx-auto mt-2 max-w-md text-xs text-gray-400">{m.activity_technical_note()}</p>
        </div>
    {:else if data.consent.value === "daily"}
        <section class="mt-5 rounded-sm border border-gray-200 px-3 py-2.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h2 class="text-sm font-bold">{m.activity_days_title()}</h2>
                <span class="text-xs text-gray-500">{m.admin_user_activity_daily_subtitle()}</span>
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
        <div class="mt-5 grid gap-3 lg:grid-cols-[1.1fr_0.9fr]">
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
                    <span class="text-xs text-gray-500">{m.activity_visits_subtitle()}</span>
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

    <p class="mt-4 border-l-[3px] border-blue-600 bg-blue-50 px-2.5 py-2 text-xs text-blue-900">
        {m.admin_user_activity_view_logged()}
    </p>
</main>

<style>
    summary::-webkit-details-marker {
        display: none;
    }

    details[open] .proof-closed {
        display: none;
    }

    details:not([open]) .proof-open {
        display: none;
    }
</style>
