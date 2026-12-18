<script>
    import { m } from "#lib/paraglide/messages.js";
    import { accountLinks } from "#lib/shared/account-nav.js";
    import SectionNav from "./SectionNav.svelte";

    let { consentsEnabled } = $props();

    const links = $derived(accountLinks(consentsEnabled));
</script>

<SectionNav
    label={m.nav_account()}
    {links}
    separatedLinks={[{ href: "/logout", label: m.nav_sign_out() }]}
/>
