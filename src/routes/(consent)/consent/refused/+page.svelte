<script>
    import { m } from "#lib/paraglide/messages.js";
</script>

<svelte:head>
    <title>{m.consent_refused_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-9 pb-24">
    <h1 class="text-xl font-bold mb-4 tracking-tight">{m.consent_refused_title()}</h1>
    <p class="mb-6 max-w-2xl text-sm text-gray-700">{m.consent_refused_message()}</p>
    <a
        href="/login"
        class="inline-block rounded-sm border border-blue-600 bg-blue-600 px-4 py-1.5 text-sm font-semibold text-white no-underline hover:border-blue-700 hover:bg-blue-700"
    >
        {m.consent_refused_sign_in()}
    </a>
</main>
