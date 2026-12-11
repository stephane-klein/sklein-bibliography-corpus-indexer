<script>
    import { m } from "#lib/paraglide/messages.js";
    import PageBody from "#lib/client/PageBody.svelte";
    import PageByline from "./_components/PageByline.svelte";

    let { data } = $props();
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

{#snippet byline()}
    <PageByline
        author={data.page.author}
        publishedLabel={data.page.publishedLabel}
        readingMinutes={data.page.readingMinutes}
    />
{/snippet}

<PageBody
    title={data.page.title}
    lang={data.page.lang}
    html={data.page.html}
    meta={data.page.author ? byline : undefined}
/>
