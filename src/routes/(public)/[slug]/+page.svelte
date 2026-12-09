<script>
    import { m } from "#lib/paraglide/messages.js";
    import PageBody from "#lib/client/PageBody.svelte";

    let { data } = $props();
</script>

<svelte:head>
    <title>{data.page.title} — {m.app_name()}</title>
</svelte:head>

<PageBody
    title={data.page.title}
    lang={data.page.lang}
    html={data.page.html}
/>
