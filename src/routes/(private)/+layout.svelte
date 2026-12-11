<script>
    import ConsentBanner from "./_components/ConsentBanner.svelte";

    let { data, children } = $props();
</script>

{#if data.consentBanner}
    <ConsentBanner
        gate={data.consentBanner}
        snoozeMinutes={data.bannerSnoozeMinutes}
    />
{/if}

{@render children()}
