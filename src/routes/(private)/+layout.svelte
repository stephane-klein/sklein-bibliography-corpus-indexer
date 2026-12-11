<script>
    import { page } from "$app/state";
    import AccountSectionNav from "./_components/AccountSectionNav.svelte";
    import AdminSectionNav from "./_components/AdminSectionNav.svelte";
    import ConsentBanner from "./_components/ConsentBanner.svelte";

    let { data, children } = $props();

    // The section bar belongs to the header area, so it sits above the consent
    // reminder. The bar is defined once here instead of in a route layout,
    // because a child layout cannot render above a parent's banner.
    function sectionOf(pathname) {
        if (pathname === "/my" || pathname.startsWith("/my/")) return "account";
        if (pathname === "/admin" || pathname.startsWith("/admin/")) return "admin";
        return null;
    }

    const section = $derived(sectionOf(page.url.pathname));
</script>

{#if section === "account"}
    <AccountSectionNav consentsEnabled={data.consentsEnabled} />
{:else if section === "admin"}
    <AdminSectionNav pendingModerationCount={data.pendingModerationCount} />
{/if}

{#if data.consentBanner}
    <ConsentBanner
        gate={data.consentBanner}
        snoozeMinutes={data.bannerSnoozeMinutes}
    />
{/if}

{@render children()}
