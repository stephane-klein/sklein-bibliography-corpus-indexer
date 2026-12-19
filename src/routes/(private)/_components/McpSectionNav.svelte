<script>
    import { m } from "#lib/paraglide/messages.js";
    import SectionNav from "./SectionNav.svelte";

    const links = $derived([
        { href: "/mcp/tokens", label: m.nav_tokens() },
        { href: "/mcp/connections", label: m.nav_connections() },
        { href: "/mcp/log", label: m.nav_mcp_log() },
    ]);
</script>

<SectionNav
    label={m.nav_mcp()}
    {links}
/>
