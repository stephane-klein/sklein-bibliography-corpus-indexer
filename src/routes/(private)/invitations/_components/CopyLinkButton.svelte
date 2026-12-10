<script>
    import { m } from "#lib/paraglide/messages.js";

    let { link } = $props();
    let copied = $state(false);

    async function copy() {
        try {
            await navigator.clipboard.writeText(link);
            copied = true;
        } catch {
            copied = false;
        }
    }
</script>

<button
    type="button"
    onclick={copy}
    class="px-2 py-1 text-xs rounded-sm border border-gray-300 bg-white cursor-pointer hover:bg-gray-50"
>
    {copied ? m.invitations_copied() : m.invitations_copy_link()}
</button>
