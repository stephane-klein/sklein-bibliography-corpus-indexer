<script>
    import { m } from "#lib/paraglide/messages.js";
    import GenerateErrorCard from "./_components/GenerateErrorCard.svelte";

    let { data, form } = $props();
</script>

<svelte:head>
    <title>{m.admin_system_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page-medium">
    <h1 class="mb-2 text-xl font-bold tracking-tight">{m.admin_system_title()}</h1>
    <p class="mb-6 text-sm text-gray-600">{m.admin_system_intro()}</p>

    {#if form?.errorKey}
        <p
            class="mb-3.5 rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
            role="alert"
        >
            {m.admin_system_generate_error_forbidden()}
        </p>
    {/if}

    <div class="grid gap-3">
        <GenerateErrorCard errorTrackingConfigured={data.errorTrackingConfigured} />
    </div>
</main>
