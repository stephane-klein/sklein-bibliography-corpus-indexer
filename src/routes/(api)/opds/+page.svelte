<script>
    import { getLocale } from "#lib/paraglide/runtime.js";

    import PageEn from "./page.en.svelte";
    import PageFr from "./page.fr.svelte";

    let { data } = $props();
</script>

{#if getLocale() === "fr"}
    <PageFr {data} />
{:else}
    <PageEn {data} />
{/if}
