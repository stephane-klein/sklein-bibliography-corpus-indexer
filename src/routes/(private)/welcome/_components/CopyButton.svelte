<script>
    import { m } from "#lib/paraglide/messages.js";

    let { text, label = m.welcome_page_copy() } = $props();

    let copied = $state(false);

    async function copy() {
        try {
            await navigator.clipboard.writeText(text);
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
    {copied ? m.welcome_page_copied() : label}
</button>
