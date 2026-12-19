<script>
    import { afterNavigate } from "$app/navigation";
    import { page } from "$app/state";
    import { m } from "#lib/paraglide/messages.js";
    import { accountLinks } from "#lib/shared/account-nav.js";
    import { isCurrentPath, navLinkClass } from "#lib/shared/nav.js";

    let { user, extra } = $props();

    let menuEl = $state(null);
    let shellEl = $state(null);
    let triggerEl = $state(null);
    let menuOpen = $state(false);

    const signupEnabled = $derived(page.data.signupEnabled ?? false);
    const invitationsEnabled = $derived(page.data.invitationsEnabled ?? false);
    const canInvite = $derived(page.data.canInvite ?? false);
    const isAdmin = $derived(page.data.isAdmin ?? false);
    const consentsEnabled = $derived(page.data.consentsEnabled ?? false);
    const accountMenuLinks = $derived(accountLinks(consentsEnabled));

    const isCurrent = (href) => isCurrentPath(page.url.pathname, href);
    const inAccountArea = $derived(isCurrent("/my"));

    function closeMenu() {
        if (menuEl?.matches(":popover-open")) menuEl.hidePopover();
    }

    function toggleMenu(event) {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();

        if (menuEl?.matches(":popover-open")) menuEl.hidePopover();
        else menuEl?.showPopover();
    }

    function syncMenuOpen(event) {
        menuOpen = event.currentTarget.matches(":popover-open");
    }

    function closeMenuOnFocusOut(event) {
        if (shellEl?.contains(event.relatedTarget)) return;
        closeMenu();
    }

    $effect(() => {
        if (!menuOpen) return;

        function closeOnOutsidePointer(event) {
            if (shellEl?.contains(event.target)) return;
            closeMenu();
        }

        function closeOnEscape(event) {
            if (event.key !== "Escape") return;
            event.preventDefault();
            closeMenu();
            triggerEl?.focus();
        }

        document.addEventListener("pointerdown", closeOnOutsidePointer);
        window.addEventListener("keydown", closeOnEscape);

        return () => {
            document.removeEventListener("pointerdown", closeOnOutsidePointer);
            window.removeEventListener("keydown", closeOnEscape);
        };
    });

    afterNavigate(closeMenu);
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
                    <a
                        href="/mcp/tokens"
                        aria-current={isCurrent("/mcp") ? "true" : undefined}
                        class={navLinkClass(isCurrent("/mcp"))}
                    >
                        {m.nav_mcp()}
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
            {#if user}
                <div
                    class="account-menu-shell"
                    bind:this={shellEl}
                    onfocusout={closeMenuOnFocusOut}
                >
                    <a
                        href="/my/profile"
                        bind:this={triggerEl}
                        class="account-menu-link"
                        class:is-current={inAccountArea}
                        aria-current={inAccountArea ? "true" : undefined}
                        aria-controls="account-menu"
                        aria-expanded={menuOpen}
                        onclick={toggleMenu}
                    >
                        {user.display_name}
                        <span
                            class="account-menu-caret"
                            aria-hidden="true"
                        ></span>
                    </a>
                    <nav
                        id="account-menu"
                        bind:this={menuEl}
                        popover="manual"
                        class="account-menu"
                        aria-label={m.nav_account()}
                        ontoggle={syncMenuOpen}
                    >
                        <ul>
                            {#each accountMenuLinks as link (link.href)}
                                <li>
                                    <a
                                        href={link.href}
                                        aria-current={isCurrent(link.href) ? "page" : undefined}
                                    >
                                        {link.label}
                                    </a>
                                </li>
                            {/each}
                            <li
                                class="account-menu-divider"
                                aria-hidden="true"
                            ></li>
                            <li>
                                <a href="/logout">{m.nav_sign_out()}</a>
                            </li>
                        </ul>
                    </nav>
                </div>
            {/if}
        </div>
    </div>
</header>

<style>
    .account-menu-shell {
        display: inline-flex;
        align-items: center;
    }

    .account-menu-link {
        display: inline-flex;
        align-items: center;
        gap: 0.25rem;
        color: #6b7280;
        font-size: 0.875rem;
        line-height: 1.25rem;
        text-decoration: none;
        white-space: nowrap;
        cursor: pointer;
        anchor-name: --account-menu;
    }

    .account-menu-caret {
        width: 0;
        height: 0;
        margin-top: 2px;
        border-left: 3px solid transparent;
        border-right: 3px solid transparent;
        border-top: 4px solid currentColor;
    }

    .account-menu-link:hover {
        color: #2563eb;
        text-decoration: underline;
    }

    .account-menu-link.is-current {
        color: #111827;
        font-weight: 600;
    }

    .account-menu-link:focus-visible {
        outline: 2px solid #2563eb;
        outline-offset: 2px;
    }

    .account-menu {
        position: fixed;
        inset: auto;
        position-anchor: --account-menu;
        top: anchor(bottom);
        right: anchor(right);
        margin: 0.25rem 0 0;
        min-width: 12rem;
        max-width: calc(100vw - 1rem);
        padding: 0.3rem 0;
        overflow: hidden;
        border: 1px solid #d1d5db;
        border-radius: 3px;
        background: #fff;
        color: #374151;
        font-size: 0.875rem;
        line-height: 1.4;
        position-try-fallbacks: flip-block, flip-inline;
    }

    .account-menu ul {
        margin: 0;
        padding: 0;
        list-style: none;
    }

    .account-menu a {
        display: block;
        padding: 0.3rem 0.75rem;
        color: #374151;
        text-decoration: none;
        white-space: nowrap;
    }

    .account-menu a:hover {
        background: #f3f4f6;
        color: #111827;
    }

    .account-menu a:focus-visible {
        outline: 2px solid #2563eb;
        outline-offset: -2px;
        background: #f3f4f6;
    }

    .account-menu a[aria-current="page"] {
        color: #111827;
        font-weight: 600;
    }

    .account-menu-divider {
        height: 1px;
        margin: 0.3rem 0;
        background: #e5e7eb;
    }
</style>
