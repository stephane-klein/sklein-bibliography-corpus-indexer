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

    .page-body :global([id]) {
        scroll-margin-top: 1rem;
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

    /* The UnoCSS preflight turns list markers off. A class-less list comes from
       the Markdown prose, so it takes the usual marker back. A collection body
       styles its own lists with utility classes such as list-none. */
    .page-body :global(ul:not([class])) {
        list-style-type: disc;
    }

    .page-body :global(ol:not([class])) {
        list-style-type: decimal;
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
</style>
