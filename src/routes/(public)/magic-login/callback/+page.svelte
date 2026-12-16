<script>
    let { data } = $props();
</script>

<svelte:head>
    <meta
        name="referrer"
        content="strict-origin"
    />
    <title>Sign in — Sklein Bibliography Corpus Indexer</title>
</svelte:head>

<main class="page-narrow">
    {#if data.invalid}
        <h1 class="text-xl font-bold mb-2 tracking-tight">Invalid or expired link</h1>
        <p class="text-sm text-gray-500 mb-6 max-w-sm">
            This magic link is invalid or has expired. Request a new one from the sign in page.
        </p>
        <a
            href="/login"
            class="text-sm text-blue-600 hover:underline"
        >
            Go to sign in
        </a>
    {/if}
</main>
