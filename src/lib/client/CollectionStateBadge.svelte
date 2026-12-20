<script>
    import { m } from "#lib/paraglide/messages.js";

    let { draft, visibility } = $props();
</script>

{#if draft}
    <span class="state-badge draft">{m.collection_draft_badge()}</span>
{:else if visibility === "public"}
    <span class="state-badge public">{m.collection_public_badge()}</span>
{:else if visibility === "shared"}
    <span class="state-badge shared">{m.collection_shared_badge()}</span>
{:else}
    <span class="state-badge private">{m.collection_private_badge()}</span>
{/if}

<style>
    .state-badge {
        display: inline-block;
        font-size: 0.62rem;
        line-height: 1.4;
        letter-spacing: 0.1em;
        text-transform: uppercase;
        font-weight: 650;
        border: 1px solid;
        padding: 1px 6px;
        white-space: nowrap;
    }

    .draft {
        color: #92400e;
        background: #fef3c7;
        border-color: #fcd34d;
    }

    .public {
        color: #166534;
        background: #dcfce7;
        border-color: #86efac;
    }

    .shared {
        color: #1e40af;
        background: #dbeafe;
        border-color: #93c5fd;
    }

    .private {
        color: #374151;
        background: #f3f4f6;
        border-color: #e5e7eb;
    }
</style>
