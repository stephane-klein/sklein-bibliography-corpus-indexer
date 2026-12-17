<script>
    import { setContext, untrack } from "svelte";
    import { page } from "$app/state";
    import { m } from "#lib/paraglide/messages.js";
    import { locales, getLocale, setLocale } from "#lib/paraglide/runtime.js";
    import { localeLabels } from "#lib/shared/locale-labels.js";
    import {
        DOCUMENTS_DENSITY_CONTEXT,
        DOCUMENTS_DENSITY_COOKIE,
        DOCUMENTS_DENSITY_DENSE,
        DOCUMENTS_DENSITY_DETAILED,
        DOCUMENTS_DENSITY_MAX_AGE,
    } from "#lib/shared/documents-density.js";
    import "uno.css";
    import "../app.css";
    import "../lib/chart-theme.css";
    import TechInfoPopup from "#lib/client/TechInfoPopup.svelte";
    import SiteHeader from "#lib/client/SiteHeader.svelte";

    let { children, data } = $props();

    const localeTitles = { en: "Switch to English", fr: "Passer en français" };
    const onDocumentsList = $derived(page.url.pathname.replace(/\/+$/, "") === "/documents");
    const isInvitationAccept = $derived(page.url.pathname.startsWith("/invitations/accept/"));
    const onSlides = $derived(/^\/slides\/[^/]+\/?$/u.test(page.url.pathname) && page.status < 400);

    let dense = $state(untrack(() => data.dense));

    function setDense(value) {
        dense = value;
        document.cookie = `${DOCUMENTS_DENSITY_COOKIE}=${
            value ? DOCUMENTS_DENSITY_DENSE : DOCUMENTS_DENSITY_DETAILED
        }; path=/; max-age=${DOCUMENTS_DENSITY_MAX_AGE}; SameSite=Lax`;
    }

    setContext(DOCUMENTS_DENSITY_CONTEXT, {
        get dense() {
            return dense;
        },
        setDense,
    });
</script>

{#if onSlides}
    {@render children()}
{:else}
    <div class="page-wrap bg-gray-50">
        <SiteHeader user={data.user}>
            {#snippet extra()}
                {#if onDocumentsList}
                    <div class="flex items-center gap-1.5 text-sm text-gray-500">
                        <span>{m.interface_density_label()}</span>
                        <span class="density-segments">
                            <button
                                type="button"
                                aria-pressed={dense}
                                onclick={() => setDense(true)}
                            >
                                {m.interface_density_dense()}
                            </button>
                            <button
                                type="button"
                                aria-pressed={!dense}
                                onclick={() => setDense(false)}
                            >
                                {m.interface_density_detailed()}
                            </button>
                        </span>
                    </div>
                {/if}
            {/snippet}
        </SiteHeader>

        <div class="content">
            {@render children()}
        </div>

        <footer class="border-t border-gray-300 bg-white">
            <div class="page px-5 py-3 text-xs text-gray-500 flex items-center justify-between">
                <nav class="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {#each data.footerNav ?? [] as entry, index (entry.key)}
                        <span class="inline-flex items-center whitespace-nowrap">
                            <a
                                href={entry.href}
                                class="text-gray-500 no-underline hover:underline"
                            >
                                {entry.label}
                            </a>
                            {#if index < data.footerNav.length - 1}
                                <span
                                    aria-hidden="true"
                                    class="ml-2 text-gray-400"
                                >
                                    ·
                                </span>
                            {/if}
                        </span>
                    {/each}
                </nav>

                {#if !isInvitationAccept}
                    <nav class="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {#each locales as locale, index (locale)}
                            <span class="inline-flex items-center whitespace-nowrap">
                                {#if locale === getLocale()}
                                    <strong>{localeLabels[locale]}</strong>
                                {:else}
                                    <button
                                        onclick={() => setLocale(locale)}
                                        title={localeTitles[locale]}
                                        class="bg-transparent border-none cursor-pointer p-0 font-inherit text-inherit hover:underline"
                                    >
                                        {localeLabels[locale]}
                                    </button>
                                {/if}
                                {#if index < locales.length - 1}
                                    <span
                                        aria-hidden="true"
                                        class="ml-2 text-gray-400"
                                    >
                                        |
                                    </span>
                                {/if}
                            </span>
                        {/each}
                    </nav>
                {/if}
            </div>
        </footer>

        <div class="metrics-root">
            <TechInfoPopup />
        </div>
    </div>
{/if}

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

    .density-segments {
        display: inline-flex;
        border: 1px solid #d1d5db;
        border-radius: 3px;
        overflow: hidden;
    }

    .density-segments button {
        border: 0;
        background: #fff;
        padding: 1px 8px;
        font: inherit;
        color: #4b5563;
        cursor: pointer;
    }

    .density-segments button + button {
        border-left: 1px solid #d1d5db;
    }

    .density-segments button:hover {
        background: #f9fafb;
    }

    .density-segments button[aria-pressed="true"] {
        background: #f3f4f6;
        color: #111827;
        font-weight: 600;
    }

    .density-segments button:focus-visible {
        outline: 2px solid #2563eb;
        outline-offset: -2px;
    }
</style>
