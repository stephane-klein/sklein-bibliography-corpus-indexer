<script>
    import { m } from "#lib/paraglide/messages.js";
    import { page } from "$app/state";
    import { isCurrentPath, navLinkClass } from "#lib/shared/nav.js";

    let { user, extra } = $props();

    const signupEnabled = $derived(page.data.signupEnabled ?? false);
    const invitationsEnabled = $derived(page.data.invitationsEnabled ?? false);
    const canInvite = $derived(page.data.canInvite ?? false);
    const isAdmin = $derived(page.data.isAdmin ?? false);

    const isCurrent = (href) => isCurrentPath(page.url.pathname, href);
</script>

<header class="border-b border-gray-300 bg-white">
    <div
        class="page px-5 py-2 flex flex-col items-start gap-y-1 sm:flex-row sm:flex-wrap sm:items-baseline sm:justify-between sm:gap-x-6"
    >
        <a
            href="/"
            class="font-bold text-base no-underline whitespace-nowrap shrink-0"
        >
            {m.app_name()}
        </a>
        <div class="flex flex-wrap items-center gap-x-5 gap-y-1">
            {#if extra}
                {@render extra()}
            {/if}
            <nav
                aria-label={m.nav_main()}
                class="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm"
            >
                {#if user}
                    <a
                        href="/welcome"
                        aria-current={isCurrent("/welcome") ? "page" : undefined}
                        class={navLinkClass(isCurrent("/welcome"))}
                    >
                        {m.nav_welcome()}
                    </a>
                    <a
                        href="/collections"
                        aria-current={isCurrent("/collections") ? "page" : undefined}
                        class={navLinkClass(isCurrent("/collections"))}
                    >
                        {m.nav_collections()}
                    </a>
                    <a
                        href="/documents"
                        aria-current={isCurrent("/documents") ? "page" : undefined}
                        class={navLinkClass(isCurrent("/documents"))}
                    >
                        {m.nav_documents()}
                    </a>
                    {#if invitationsEnabled && canInvite}
                        <a
                            href="/invitations"
                            aria-current={isCurrent("/invitations") ? "page" : undefined}
                            class={navLinkClass(isCurrent("/invitations"))}
                        >
                            {m.nav_invitations()}
                        </a>
                    {/if}
                    {#if isAdmin}
                        <a
                            href="/admin/users"
                            aria-current={isCurrent("/admin") ? "true" : undefined}
                            class={navLinkClass(isCurrent("/admin"))}
                        >
                            {m.nav_admin()}
                        </a>
                    {/if}
                    <a
                        href="/my/profile"
                        aria-current={isCurrent("/my") ? "true" : undefined}
                        class={navLinkClass(isCurrent("/my"))}
                    >
                        {m.nav_account()}
                    </a>
                    <a
                        href="/logout"
                        class={navLinkClass(false)}
                    >
                        {m.nav_sign_out()}
                    </a>
                {:else}
                    <a
                        href="/login"
                        class={navLinkClass(false)}
                    >
                        {m.sign_in()}
                    </a>
                    {#if signupEnabled}
                        <a
                            href="/signup"
                            class={navLinkClass(false)}
                        >
                            {m.create_account()}
                        </a>
                    {/if}
                {/if}
            </nav>
        </div>
    </div>
</header>
