<script>
    import { m } from "#lib/paraglide/messages.js";
    import { page } from "$app/state";

    let loginHref = $derived(`/login?next=${encodeURIComponent(page.url.pathname)}`);
</script>

<svelte:head>
    {#if page.status === 403}
        <title>{m.pages_login_required_title()} — {m.app_name()}</title>
    {:else if page.status === 503}
        <title>{m.error_503_title()} — {m.app_name()}</title>
    {:else if page.status === 404}
        <title>{m.error_404_title()} — {m.app_name()}</title>
    {:else}
        <title>{m.error_generic_title()} — {m.app_name()}</title>
    {/if}
</svelte:head>

<main class="page-narrow">
    {#if page.status === 403}
        <p class="font-mono text-xs font-bold text-red-600 uppercase tracking-wider mb-2">403</p>

        <h1 class="text-2xl font-bold mb-2 tracking-tight">{m.pages_login_required_title()}</h1>
        <p class="text-sm text-gray-500 mb-6 max-w-md">
            {m.pages_login_required_message()}
        </p>
        <a
            href={loginHref}
            class="inline-block px-4 py-1.5 bg-blue-600 text-white border border-blue-600 rounded-sm text-sm font-semibold no-underline hover:bg-blue-700"
        >
            {m.pages_login_cta()}
        </a>
    {:else if page.status === 503}
        <p class="font-mono text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">503</p>

        <h1 class="text-2xl font-bold mb-2 tracking-tight">{m.error_503_title()}</h1>
        <p class="text-sm text-gray-500 mb-6 max-w-md">
            {m.error_503_message()}
        </p>
    {:else if page.status === 404}
        <p class="font-mono text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">404</p>

        <h1 class="text-2xl font-bold mb-2 tracking-tight">{m.error_404_title()}</h1>
        <p class="text-sm text-gray-500 mb-6 max-w-md">
            {m.error_404_message()}
        </p>
        <a
            href="/"
            class="inline-block px-4 py-1.5 bg-blue-600 text-white border border-blue-600 rounded-sm text-sm font-semibold no-underline hover:bg-blue-700"
        >
            {m.error_404_cta_home()}
        </a>
    {:else}
        <p class="font-mono text-xs font-bold text-red-600 uppercase tracking-wider mb-2">{page.status}</p>

        <h1 class="text-2xl font-bold mb-2 tracking-tight">{m.error_generic_title()}</h1>
        <p class="text-sm text-gray-500 mb-6 max-w-md">
            {m.error_generic_message()}
        </p>
        <a
            href="/"
            class="inline-block px-4 py-1.5 bg-blue-600 text-white border border-blue-600 rounded-sm text-sm font-semibold no-underline hover:bg-blue-700"
        >
            {m.error_generic_cta_home()}
        </a>
    {/if}
</main>
