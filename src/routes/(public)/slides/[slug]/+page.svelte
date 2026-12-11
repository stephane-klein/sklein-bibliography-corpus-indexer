<script>
    import { m } from "#lib/paraglide/messages.js";
    import SlidesDeck from "./_components/SlidesDeck.svelte";

    let { data } = $props();
</script>

<svelte:head>
    <title>{data.slideshow.title} — {m.slides_title()}</title>
    <meta
        name="robots"
        content="noindex"
    />
</svelte:head>

<SlidesDeck
    slides={data.slides}
    title={data.slideshow.title}
    lang={data.slideshow.lang}
    returnUrl={data.returnUrl}
/>
