<script>
    import { m } from "#lib/paraglide/messages.js";
    import { locales, getLocale, setLocale } from "#lib/paraglide/runtime.js";
    import { localeLabels } from "#lib/shared/locale-labels.js";
    import "uno.css";
    import "../app.css";
    import TechInfoPopup from "#lib/client/TechInfoPopup.svelte";
    import SiteHeader from "#lib/client/SiteHeader.svelte";

    let { children, data } = $props();

    const localeTitles = { en: "Switch to English", fr: "Passer en français" };
</script>

<div class="page-wrap bg-gray-50">
    <SiteHeader user={data.user} />

    <div class="content">
        {@render children()}
    </div>

    <footer class="border-t border-gray-300 bg-white">
        <div class="page px-5 py-3 text-xs text-gray-500 flex items-center justify-between">
            <nav class="flex flex-wrap items-center gap-1">
                <a
                    href="/mcp"
                    class="text-gray-500 no-underline hover:underline">{m.footer_mcp()}</a
                >
                |
                <a
                    href="/opds"
                    class="text-gray-500 no-underline hover:underline">{m.footer_opds()}</a
                >
                |
                <a
                    href="/api/reference"
                    class="text-gray-500 no-underline hover:underline">{m.footer_api()}</a
                >
                {#each data.footerPages ?? [] as page (page.slug)}
                    |
                    <a
                        href={`/${page.slug}/`}
                        class="text-gray-500 no-underline hover:underline">{page.title}</a
                    >
                {/each}
            </nav>

            <nav class="flex text-sm">
                {#each locales as locale (locale)}
                    {#if locale === getLocale()}
                        <strong>{localeLabels[locale]}</strong>
                    {:else}
                        <button
                            onclick={() => setLocale(locale)}
                            title={localeTitles[locale]}
                            class="bg-transparent border-none cursor-pointer p-0 font-inherit text-inherit hover:underline"
                            >{localeLabels[locale]}</button
                        >
                    {/if}
                    {#if locale !== locales[locales.length - 1]}<span class="ml-0.5"> |</span>
                    {/if}
                {/each}
            </nav>
        </div>
    </footer>

    <div class="metrics-root">
        <TechInfoPopup />
    </div>
</div>

<style>
    .page-wrap {
        position: relative;
        display: flex;
        flex-direction: column;
        min-height: 100vh;
        min-height: 100dvh;
    }

    .content {
        flex: 1;
    }

    .metrics-root {
        position: absolute;
        bottom: 0;
        right: 0;
    }
</style>
