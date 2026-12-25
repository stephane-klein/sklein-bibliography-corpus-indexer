<script>
    import { m } from "#lib/paraglide/messages.js";

    let { errorTrackingConfigured = false } = $props();
</script>

<section
    class="rounded-sm border border-gray-200 px-3 py-2.5"
    aria-labelledby="admin-system-generate-error-title"
>
    <h2
        id="admin-system-generate-error-title"
        class="text-sm font-bold"
    >
        {m.admin_system_generate_error_title()}
    </h2>

    <p class="mt-1.5 max-w-3xl text-sm text-gray-600">
        {m.admin_system_generate_error_description()}
    </p>

    <p class="mt-2 text-xs text-gray-600">
        {#if errorTrackingConfigured}
            {m.admin_system_generate_error_tracking_enabled()}
        {:else}
            {m.admin_system_generate_error_tracking_disabled()}
        {/if}
    </p>

    <form
        class="mt-3"
        method="POST"
        action="?/generateError"
    >
        <button
            type="submit"
            class="cursor-pointer rounded-sm border border-red-600 bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:border-red-700 hover:bg-red-700"
        >
            {m.admin_system_generate_error_button()}
        </button>
    </form>

    <div class="mt-3 border-t border-gray-100 pt-2.5">
        <h3 class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
            {m.admin_system_generate_error_expected_title()}
        </h3>
        <ul class="mt-1.5 list-disc space-y-1 pl-5 text-sm text-gray-600">
            <li>{m.admin_system_generate_error_expected_status()}</li>
            <li>{m.admin_system_generate_error_expected_log()}</li>
            <li>{m.admin_system_generate_error_expected_tracker()}</li>
        </ul>
    </div>

    <div class="mt-3 border-t border-gray-100 pt-2.5">
        <h3 class="text-[10px] font-bold uppercase tracking-wider text-gray-500">
            {m.admin_system_generate_error_api_title()}
        </h3>
        <p class="mt-1.5 max-w-3xl text-sm text-gray-600">
            {m.admin_system_generate_error_api_description()}
        </p>
    </div>
</section>
