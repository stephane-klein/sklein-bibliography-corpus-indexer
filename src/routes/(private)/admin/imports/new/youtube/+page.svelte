<script>
    import { m } from "#lib/paraglide/messages.js";
    import YoutubeImportForm from "./_components/YoutubeImportForm.svelte";
</script>

<svelte:head>
    <title>{m.admin_imports_youtube_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <p class="mb-3 text-sm">
        <a
            class="text-blue-700 no-underline hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
            href="/admin/imports/"
        >
            ← {m.admin_import_back()}
        </a>
    </p>
    <h1
        id="youtube-import-title"
        class="mb-6 text-xl font-bold"
    >
        {m.admin_imports_youtube_title()}
    </h1>

    <YoutubeImportForm />
</main>
