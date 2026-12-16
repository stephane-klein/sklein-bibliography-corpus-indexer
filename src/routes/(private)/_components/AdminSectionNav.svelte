<script>
    import { page } from "$app/state";
    import { m } from "#lib/paraglide/messages.js";
    import { isCurrentPath, navLinkClass } from "#lib/shared/nav.js";

    let { pendingModerationCount } = $props();

    const isCurrent = (href) => isCurrentPath(page.url.pathname, href);
</script>

<div class="border-b border-gray-200 bg-gray-100">
    <nav
        aria-label={m.nav_admin()}
        class="page px-5 py-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm"
    >
        <a
            href="/admin/users"
            aria-current={isCurrent("/admin/users") ? "page" : undefined}
            class={navLinkClass(isCurrent("/admin/users"))}
        >
            {m.nav_users()}
        </a>
        <a
            href="/admin/invitations"
            aria-current={isCurrent("/admin/invitations") ? "page" : undefined}
            class={navLinkClass(isCurrent("/admin/invitations"))}
        >
            {m.nav_moderation()}{#if pendingModerationCount > 0}
                ({pendingModerationCount}){/if}
        </a>
        <a
            href="/admin/activity"
            aria-current={isCurrent("/admin/activity") ? "page" : undefined}
            class={navLinkClass(isCurrent("/admin/activity"))}
        >
            {m.nav_activity()}
        </a>
    </nav>
</div>
