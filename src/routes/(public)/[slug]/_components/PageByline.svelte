<script>
    import { m } from "#lib/paraglide/messages.js";

    let { author, publishedLabel = null, readingMinutes = null } = $props();

    const initials = $derived(
        author
            .split(/\s+/u)
            .filter((word) => word.length > 0)
            .slice(0, 2)
            .map((word) => word[0])
            .join("")
            .toUpperCase(),
    );

    const metaLine = $derived(
        [
            publishedLabel === null ? null : m.page_published_on({ date: publishedLabel }),
            readingMinutes === null ? null : m.page_reading_time({ minutes: readingMinutes }),
        ]
            .filter((part) => part !== null)
            .join(" · "),
    );
</script>

<div class="page-byline">
    <span
        class="page-byline-avatar"
        aria-hidden="true"
    >
        {initials}
    </span>
    <div>
        <p class="page-byline-name">{author}</p>
        {#if metaLine}
            <p class="page-byline-meta">{metaLine}</p>
        {/if}
    </div>
</div>

<style>
    .page-byline {
        display: flex;
        align-items: center;
        gap: 0.75rem;
        /* PageBody already leaves 0.6rem under the title; this restores the
           1.5rem gap the page header uses. */
        padding-top: 0.9rem;
        padding-bottom: 1rem;
        border-bottom: 1px solid #e5e7eb;
    }

    .page-byline-avatar {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: none;
        width: 2.5rem;
        height: 2.5rem;
        border-radius: 50%;
        background: #e5e7eb;
        color: #4b5563;
        font-size: 0.8125rem;
        font-weight: 600;
        letter-spacing: 0.02em;
    }

    /* The page prose sets a bottom margin on every paragraph. The parent
       selector outranks it, so the byline keeps its own rhythm. */
    .page-byline .page-byline-name {
        margin: 0;
        font-size: 1rem;
        font-weight: 600;
        line-height: 1.3;
        color: #111827;
    }

    .page-byline .page-byline-meta {
        margin: 0.15rem 0 0;
        font-size: 0.8125rem;
        line-height: 1.4;
        color: #6b7280;
    }

    @media (max-width: 480px) {
        .page-byline-avatar {
            width: 2.25rem;
            height: 2.25rem;
            font-size: 0.75rem;
        }
    }
</style>
