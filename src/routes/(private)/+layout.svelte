<script>
    import { page } from "$app/state";
    import { isCurrentPath } from "#lib/shared/nav.js";
    import AccountSectionNav from "./_components/AccountSectionNav.svelte";
    import AdminSectionNav from "./_components/AdminSectionNav.svelte";
    import McpSectionNav from "./_components/McpSectionNav.svelte";
    import ConsentBanner from "./_components/ConsentBanner.svelte";

    let { data, children } = $props();

    // The account and admin pages keep the section sidebar on every page. The
    // MCP log keeps the full width its table needs and has no sidebar.
    function sectionOf(pathname) {
        if (isCurrentPath(pathname, "/my")) return "account";
        if (isCurrentPath(pathname, "/admin")) return "admin";
        if (isCurrentPath(pathname, "/mcp/tokens") || isCurrentPath(pathname, "/mcp/connections")) return "mcp";
        return null;
    }

    const section = $derived(sectionOf(page.url.pathname));
</script>

{#if data.consentBanner}
    <ConsentBanner
        gate={data.consentBanner}
        snoozeMinutes={data.bannerSnoozeMinutes}
    />
{/if}

{#if section}
    <div class="section-layout">
        <aside class="section-sidebar">
            {#if section === "account"}
                <AccountSectionNav consentsEnabled={data.consentsEnabled} />
            {:else if section === "admin"}
                <AdminSectionNav pendingModerationCount={data.pendingModerationCount} />
            {:else}
                <McpSectionNav />
            {/if}
        </aside>
        <div class="section-content">
            {@render children()}
        </div>
    </div>
{:else}
    {@render children()}
{/if}

<style>
    .section-layout {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        max-width: 1920px;
        margin-inline: auto;
    }

    .section-sidebar {
        padding: 0.5rem 1.25rem;
        border-bottom: 1px solid #e5e7eb;
        background: #f3f4f6;
    }

    .section-content {
        min-width: 0;
    }

    @media (min-width: 768px) {
        .section-layout {
            grid-template-columns: 13rem minmax(0, 1fr);
            column-gap: 2rem;
            padding-inline: 1.25rem;
        }

        .section-sidebar {
            position: sticky;
            top: 1rem;
            align-self: start;
            padding: 1.5rem 0 0;
            border-bottom: 0;
            background: transparent;
        }
    }
</style>
