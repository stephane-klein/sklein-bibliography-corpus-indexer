<script>
    import { m } from "#lib/paraglide/messages.js";

    let { nanoid, ownerName, createdLabel, updatedLabel } = $props();

    let state = $state("idle");

    async function copyNanoid() {
        try {
            await navigator.clipboard.writeText(nanoid);
            state = "copied";
        } catch {
            state = "failed";
        }

        setTimeout(() => {
            state = "idle";
        }, 1500);
    }
</script>

<div class="collection-identity">
    <div class="row">
        <span class="badge">{m.collection_badge()}</span>
        <span
            class="separator"
            aria-hidden="true">·</span
        >
        <span class="owner">{m.collection_by({ name: ownerName })}</span>
        <span
            class="separator"
            aria-hidden="true">·</span
        >
        <button
            type="button"
            class="nanoid"
            onclick={copyNanoid}
            aria-label={m.collection_nanoid_copy_label()}
            title={m.collection_nanoid_copy_label()}
        >
            <code>{nanoid}</code>
            <span
                class="copy"
                data-state={state}
            >
                {#if state === "copied"}
                    {m.collection_nanoid_copied()}
                {:else if state === "failed"}
                    {m.collection_nanoid_copy_failed()}
                {:else}
                    {m.collection_nanoid_copy()}
                {/if}
            </span>
        </button>
    </div>
    <p class="dates">
        {m.collection_created({ date: createdLabel })}
        <span
            class="separator"
            aria-hidden="true">·</span
        >
        {m.collection_updated({ date: updatedLabel })}
    </p>
</div>

<style>
    .collection-identity {
        display: flex;
        flex-direction: column;
        gap: 0.4rem;
        font-size: 0.75rem;
    }

    .row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.6rem;
    }

    .dates {
        margin: 0;
        color: #6b7280;
    }

    .badge {
        font-size: 0.62rem;
        letter-spacing: 0.1em;
        text-transform: uppercase;
        font-weight: 650;
        color: #374151;
        background: #f3f4f6;
        border: 1px solid #e5e7eb;
        padding: 1px 6px;
    }

    .separator {
        color: #d1d5db;
    }

    .owner {
        color: #4b5563;
    }

    .nanoid {
        display: inline-flex;
        align-items: stretch;
        padding: 0;
        border: 1px solid #d1d5db;
        background: #fff;
        font: inherit;
        color: #111827;
        cursor: pointer;
    }

    .nanoid:hover .copy {
        text-decoration: underline;
    }

    .nanoid:focus-visible {
        outline: 2px solid #2563eb;
        outline-offset: 1px;
    }

    code {
        font-family: ui-monospace, "Cascadia Code", "Source Code Pro", monospace;
        font-size: 0.78rem;
        padding: 2px 8px;
    }

    .copy {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-left: 1px solid #e5e7eb;
        background: #f9fafb;
        color: #2563eb;
        font-size: 0.72rem;
    }

    .copy[data-state="copied"] {
        color: #15803d;
    }

    .copy[data-state="failed"] {
        color: #b91c1c;
    }
</style>
