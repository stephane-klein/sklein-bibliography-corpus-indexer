<script>
    import { m } from "#lib/paraglide/messages.js";
    import PageBody from "#lib/client/PageBody.svelte";
    import PageByline from "./_components/PageByline.svelte";
    import PageToc from "./_components/PageToc.svelte";

    let { data } = $props();

    const slidesHref = $derived(data.page.slides === null ? null : `/slides/${data.page.slides}/`);
</script>

<svelte:head>
    <title>{data.page.title} — {m.app_name()}</title>
    {#if data.page.author}
        <meta
            name="author"
            content={data.page.author}
        />
    {/if}
</svelte:head>

{#snippet pageMeta()}
    {#if data.page.author}
        <PageByline
            author={data.page.author}
            publishedLabel={data.page.publishedLabel}
            readingMinutes={data.page.readingMinutes}
        />
    {/if}
    {#if slidesHref}
        <div class="page-slides">
            <a href={slidesHref}>{m.page_slides_link()}</a>
        </div>
    {/if}
{/snippet}

<PageBody
    title={data.page.title}
    lang={data.page.lang}
    html={data.page.html}
    meta={data.page.author || slidesHref ? pageMeta : undefined}
/>

{#if data.page.toc}
    <PageToc
        title={data.page.title}
        contentKey={data.page.html}
    />
{/if}

<style>
    .page-slides {
        margin-top: 0.75rem;
    }

    .page-slides a {
        color: #2563eb;
        font-size: 0.9375rem;
        font-weight: 500;
        text-decoration: none;
    }

    .page-slides a:hover {
        text-decoration: underline;
    }
</style>
