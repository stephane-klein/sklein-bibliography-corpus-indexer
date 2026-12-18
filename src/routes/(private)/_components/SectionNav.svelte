<script>
    import { page } from "$app/state";
    import { isCurrentPath } from "#lib/shared/nav.js";

    let { label, links, separatedLinks = [] } = $props();

    const isCurrent = (href) => isCurrentPath(page.url.pathname, href);
</script>

<nav
    aria-label={label}
    class="section-nav"
>
    <ul>
        {#each links as link (link.href)}
            <li>
                <a
                    href={link.href}
                    aria-current={isCurrent(link.href) ? "page" : undefined}
                >
                    {link.label}
                </a>
            </li>
        {/each}
        {#if separatedLinks.length > 0}
            <li
                class="section-nav-divider"
                aria-hidden="true"
            ></li>
            {#each separatedLinks as link (link.href)}
                <li>
                    <a
                        href={link.href}
                        aria-current={isCurrent(link.href) ? "page" : undefined}
                    >
                        {link.label}
                    </a>
                </li>
            {/each}
        {/if}
    </ul>
</nav>

<style>
    .section-nav ul {
        display: flex;
        flex-wrap: wrap;
        gap: 0.25rem 1rem;
        margin: 0;
        padding: 0;
        list-style: none;
        font-size: 0.875rem;
        line-height: 1.4;
    }

    .section-nav a {
        display: block;
        padding: 0.15rem 0;
        color: #6b7280;
        text-decoration: none;
    }

    .section-nav a:hover {
        color: #2563eb;
        text-decoration: underline;
    }

    .section-nav a[aria-current="page"] {
        color: #111827;
        font-weight: 600;
    }

    .section-nav a:focus-visible {
        outline: 2px solid #2563eb;
        outline-offset: 2px;
    }

    .section-nav-divider {
        display: none;
        list-style: none;
    }

    @media (min-width: 768px) {
        .section-nav ul {
            flex-direction: column;
            flex-wrap: nowrap;
            gap: 0;
        }

        .section-nav a {
            margin-left: -0.6rem;
            padding: 0.3rem 0.6rem;
            border-left: 2px solid transparent;
            white-space: nowrap;
        }

        .section-nav a[aria-current="page"] {
            border-left-color: #2563eb;
        }

        .section-nav-divider {
            display: block;
            width: auto;
            height: 1px;
            align-self: stretch;
            margin: 0.4rem 0 0.4rem -0.6rem;
            background: #e5e7eb;
        }
    }
</style>
