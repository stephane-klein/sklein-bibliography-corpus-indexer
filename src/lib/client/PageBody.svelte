<script>
    let { title, lang = undefined, html, wide = false, beforeTitle, meta, children } = $props();
</script>

<main class="page px-5 pt-7 pb-16">
    <article
        class="page-body"
        class:page-body-wide={wide}
        style:max-width={wide ? "68rem" : null}
        {lang}
    >
        {@render beforeTitle?.()}
        <h1 class="page-title">{title}</h1>
        {#if meta}
            <div class="page-meta">{@render meta()}</div>
        {/if}
        <!-- The HTML comes from renderMarkdown, where raw HTML is escaped, or from a collection body imported by the admin CLI, which the CSP protects. -->
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html html}
    </article>
    {@render children?.()}
</main>

<style>
    .page-body {
        max-width: 46rem;
        margin-inline: auto;
        font-size: 1.0625rem;
        line-height: 1.7;
        color: #1f2937;
        overflow-wrap: break-word;
    }

    .page-body.page-body-wide {
        max-width: 68rem;
    }

    .page-body > .page-title {
        font-size: 1.75rem;
        line-height: 1.2;
        font-weight: 700;
        letter-spacing: -0.02em;
        margin: 0 0 1.5rem;
    }

    /* A meta row sits under the title, so the title keeps a short gap. */
    .page-body > .page-title:has(+ .page-meta) {
        margin-bottom: 0.6rem;
    }

    .page-body > .page-meta {
        margin: 0 0 1.5rem;
    }

    .page-body :global(p) {
        margin: 0 0 1.15em;
    }

    .page-body :global(h1) {
        font-size: 1.6rem;
        font-weight: 700;
        line-height: 1.25;
        margin: 2em 0 0.7em;
    }

    .page-body :global(h2) {
        font-size: 1.3rem;
        font-weight: 700;
        line-height: 1.3;
        margin: 2.2em 0 0.7em;
    }

    .page-body :global(h3) {
        font-size: 1.1rem;
        font-weight: 700;
        margin: 1.8em 0 0.6em;
    }

    .page-body :global(h4),
    .page-body :global(h5),
    .page-body :global(h6) {
        font-size: 1rem;
        font-weight: 600;
        margin: 1.6em 0 0.5em;
    }

    .page-body :global(a) {
        color: #2563eb;
        text-decoration: none;
    }

    .page-body :global(a:hover) {
        text-decoration: underline;
    }

    .page-body :global(ul),
    .page-body :global(ol) {
        margin: 0 0 1.15em;
        padding-left: 1.5em;
    }

    .page-body :global(li) {
        margin: 0.35em 0;
    }

    .page-body :global(blockquote) {
        margin: 1.5em 0;
        padding-left: 1em;
        border-left: 3px solid #e5e7eb;
        color: #4b5563;
    }

    .page-body :global(hr) {
        border: 0;
        border-top: 1px solid #e5e7eb;
        margin: 2em 0;
    }

    .page-body :global(img) {
        max-width: 100%;
        height: auto;
    }

    .page-body :global(pre) {
        overflow-x: auto;
        padding: 0.9em 1em;
        background: #f3f4f6;
        border-radius: 0.25rem;
        font-size: 0.875rem;
    }

    .page-body :global(code) {
        font-size: 0.9em;
    }

    .page-body :global(.table-wrap) {
        margin: 1.5em 0;
        overflow-x: auto;
    }

    .page-body :global(table) {
        width: 100%;
        border-collapse: collapse;
        font-size: 0.875rem;
        line-height: 1.5;
    }

    .page-body :global(th),
    .page-body :global(td) {
        padding: 0.4em 0.7em;
        border-bottom: 1px solid #e5e7eb;
        text-align: left;
        vertical-align: top;
    }

    .page-body :global(th) {
        font-weight: 600;
        background: #f9fafb;
    }

    .page-body :global(.footnotes) {
        margin-top: 2.5em;
        font-size: 0.875rem;
        line-height: 1.6;
        color: #4b5563;
    }

    .page-body :global(.footnotes-sep) {
        border: 0;
        border-top: 1px solid #e5e7eb;
        margin: 2.5em 0 1em;
    }

    .page-body :global(.footnote-ref) {
        font-size: 0.75em;
        line-height: 0;
    }

    .page-body :global(.footnote-backref) {
        margin-left: 0.3em;
        text-decoration: none;
    }

    .page-body :global(.timeline-lead) {
        margin: 0 0 1.5rem;
        color: #4b5563;
    }

    .page-body :global(.year-group) {
        margin: 2.5rem 0 0;
    }

    .page-body :global(.year-marker) {
        display: flex;
        align-items: baseline;
        gap: 0.75rem;
        margin: 0 0 1rem;
        padding-bottom: 0.4rem;
        border-bottom: 2px solid #1f2937;
    }

    .page-body :global(.year-marker b) {
        font-size: 1.75rem;
        line-height: 1;
    }

    .page-body :global(.year-marker span) {
        font-size: 0.7rem;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        color: #6b7280;
    }

    .page-body :global(.year-list) {
        display: flex;
        flex-direction: column;
        gap: 0.4rem;
    }

    .page-body :global(.entry) {
        position: relative;
        border: 1px solid #e5e7eb;
        background: #fffdf8;
        cursor: pointer;
    }

    .page-body :global(.entry:hover) {
        background: #f9fafb;
    }

    .page-body :global(.entry-head) {
        display: grid;
        grid-template-columns: 7rem 8rem minmax(0, 1fr) 12rem;
        align-items: center;
        gap: 1rem;
        padding: 0.65rem 0.9rem;
    }

    .page-body :global(.e-date) {
        font-size: 0.85rem;
        color: #6b7280;
    }

    .page-body :global(.e-channel) {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        font-size: 0.85rem;
        font-weight: 600;
        color: #374151;
    }

    .page-body :global(.e-channel .dot) {
        width: 0.5rem;
        height: 0.5rem;
        border-radius: 999px;
        background: #9ca3af;
    }

    .page-body :global(.e-title) {
        font-weight: 600;
        color: #2563eb;
        text-decoration: none;
    }

    .page-body :global(.e-title:hover) {
        text-decoration: underline;
    }

    /* The title link covers the whole entry frame, so the frame is clickable. */
    .page-body :global(.e-title::after) {
        content: "";
        position: absolute;
        inset: 0;
        z-index: 1;
    }

    .page-body :global(.e-theme) {
        font-size: 0.7rem;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: #6b7280;
        border-left: 3px solid #d1d5db;
        padding-left: 0.5rem;
    }

    .page-body :global(.e-body) {
        padding: 0 0.9rem 0.75rem;
    }

    .page-body :global(.e-body p) {
        margin: 0.55rem 0 0;
        font-size: 0.92rem;
        color: #4b5563;
    }

    .page-body :global(.entry-le .dot) {
        background: #0f766e;
    }

    .page-body :global(.entry-mr-phi .dot) {
        background: #b45309;
    }

    .page-body :global(.entry-politikon .dot) {
        background: #1d4ed8;
    }

    .page-body :global(.entry-le-precepteur .dot) {
        background: #6d28d9;
    }

    /* Generic channel slots: a collection picks a number, the stylesheet gives
       the colour. Keep this list in step with COLLECTION_CHANNEL_CLASSES. */
    .page-body :global(.entry-channel-1 .dot) {
        background: #0f766e;
    }

    .page-body :global(.entry-channel-2 .dot) {
        background: #b45309;
    }

    .page-body :global(.entry-channel-3 .dot) {
        background: #1d4ed8;
    }

    .page-body :global(.entry-channel-4 .dot) {
        background: #6d28d9;
    }

    .page-body :global(.entry-channel-5 .dot) {
        background: #be123c;
    }

    .page-body :global(.entry-channel-6 .dot) {
        background: #475569;
    }

    .page-body :global(.entry-theme-meta .e-theme) {
        color: #6d28d9;
        border-left-color: #6d28d9;
    }

    .page-body :global(.entry-theme-util .e-theme) {
        color: #c2410c;
        border-left-color: #c2410c;
    }

    .page-body :global(.entry-theme-deonto .e-theme) {
        color: #1d4ed8;
        border-left-color: #1d4ed8;
    }

    .page-body :global(.entry-theme-vertu .e-theme) {
        color: #15803d;
        border-left-color: #15803d;
    }

    .page-body :global(.entry-theme-appliquee .e-theme) {
        color: #be123c;
        border-left-color: #be123c;
    }

    .page-body :global(.entry-theme-justice .e-theme) {
        color: #0e7490;
        border-left-color: #0e7490;
    }

    .page-body :global(.entry-theme-critique .e-theme) {
        color: #475569;
        border-left-color: #475569;
    }

    .page-body :global(.entry-theme-bonheur .e-theme) {
        color: #a16207;
        border-left-color: #a16207;
    }

    .page-body :global(.entry-theme-religion .e-theme) {
        color: #b45309;
        border-left-color: #b45309;
    }

    /* Generic theme slots. Keep this list in step with COLLECTION_THEME_CLASSES. */
    .page-body :global(.entry-theme-1 .e-theme) {
        color: #0e7490;
        border-left-color: #0e7490;
    }

    .page-body :global(.entry-theme-2 .e-theme) {
        color: #1d4ed8;
        border-left-color: #1d4ed8;
    }

    .page-body :global(.entry-theme-3 .e-theme) {
        color: #b91c1c;
        border-left-color: #b91c1c;
    }

    .page-body :global(.entry-theme-4 .e-theme) {
        color: #475569;
        border-left-color: #475569;
    }

    .page-body :global(.entry-theme-5 .e-theme) {
        color: #15803d;
        border-left-color: #15803d;
    }

    .page-body :global(.entry-theme-6 .e-theme) {
        color: #7c3aed;
        border-left-color: #7c3aed;
    }

    .page-body :global(.entry-theme-7 .e-theme) {
        color: #c2410c;
        border-left-color: #c2410c;
    }

    .page-body :global(.entry-theme-8 .e-theme) {
        color: #a16207;
        border-left-color: #a16207;
    }

    @media (max-width: 720px) {
        .page-body :global(.entry-head) {
            grid-template-columns: 1fr auto;
            gap: 0.25rem 0.75rem;
        }

        .page-body :global(.e-date) {
            grid-column: 1;
        }

        .page-body :global(.e-channel) {
            grid-column: 2;
            justify-self: end;
        }

        .page-body :global(.e-title),
        .page-body :global(.e-theme) {
            grid-column: 1 / -1;
        }
    }
</style>
