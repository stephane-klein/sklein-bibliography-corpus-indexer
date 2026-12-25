<script>
    import { m } from "#lib/paraglide/messages.js";
    import SectionNav from "./SectionNav.svelte";

    let { pendingModerationCount } = $props();

    const links = $derived([
        { href: "/admin/users", label: m.nav_users() },
        {
            href: "/admin/invitations",
            label:
                pendingModerationCount > 0 ? `${m.nav_moderation()} (${pendingModerationCount})` : m.nav_moderation(),
        },
        { href: "/admin/activity", label: m.nav_activity() },
        { href: "/admin/imports", label: m.nav_imports() },
        { href: "/admin/costs", label: m.nav_costs() },
        { href: "/admin/system", label: m.nav_system() },
    ]);
</script>

<SectionNav
    label={m.nav_admin()}
    {links}
/>
