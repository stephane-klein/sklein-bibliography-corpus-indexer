<script>
    import { m } from "#lib/paraglide/messages.js";
    import { createFloating, flip, offset, shift } from "svelte-floating-attach";
    import CollectionDraftBadge from "#lib/client/CollectionDraftBadge.svelte";

    let { nanoid, ownerName, draft, createdLabel, updatedLabel } = $props();

    let state = $state("idle");
    let helpOpen = $state(false);
    let helpSide = $state(null);
    let helpBox = $state(null);
    let helpButton = $state(null);

    const { ref: helpTrigger, content: helpContent, arrow: helpArrow, arrowMiddleware } = createFloating();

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

    function placeHelp({ placement }) {
        helpSide = placement.split("-")[0];
    }

    function closeHelp() {
        helpOpen = false;
        helpSide = null;
    }

    function toggleHelp() {
        if (helpOpen) {
            closeHelp();
            return;
        }

        helpOpen = true;
    }

    $effect(() => {
        if (!helpOpen) return;

        function closeOutside(event) {
            if (helpBox?.contains(event.target)) return;
            closeHelp();
        }

        function closeOnEscape(event) {
            if (event.key !== "Escape") return;
            closeHelp();
            helpButton?.focus();
        }

        document.addEventListener("click", closeOutside);
        window.addEventListener("keydown", closeOnEscape);

        return () => {
            document.removeEventListener("click", closeOutside);
            window.removeEventListener("keydown", closeOnEscape);
        };
    });
</script>

<div
    class="collection-identity"
    bind:this={helpBox}
>
    <div class="row">
        <span class="badge">{m.collection_badge()}</span>
        {#if draft}
            <CollectionDraftBadge />
        {/if}
        <span
            class="separator"
            aria-hidden="true"
        >
            ·
        </span>
        <span class="owner">{m.collection_by({ name: ownerName })}</span>
        <span
            class="separator code-separator"
            aria-hidden="true"
        >
            ·
        </span>
        <div class="code">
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
            <button
                type="button"
                class="help-button"
                bind:this={helpButton}
                {@attach helpTrigger}
                aria-label={m.collection_nanoid_help_label()}
                aria-expanded={helpOpen}
                aria-controls={helpOpen ? "collection-nanoid-help" : undefined}
                onclick={toggleHelp}
            >
                ?
            </button>
        </div>
    </div>
    {#if helpOpen}
        <div
            class="help-bubble"
            id="collection-nanoid-help"
            role="note"
            data-side={helpSide}
            {@attach helpContent({
                placement: "bottom",
                strategy: "fixed",
                middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 }), arrowMiddleware({ padding: 6 })],
                onComputed: placeHelp,
            })}
        >
            {m.collection_nanoid_help()}
            <span
                class="help-arrow"
                {@attach helpArrow}
            ></span>
        </div>
    {/if}
    <p class="dates">
        {m.collection_created({ date: createdLabel })}
        <span
            class="separator"
            aria-hidden="true"
        >
            ·
        </span>
        {m.collection_updated({ date: updatedLabel })}
    </p>
    {#if draft}
        <p class="draft-note">{m.collection_draft_visibility_note()}</p>
    {/if}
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

    .draft-note {
        margin: 0;
        color: #92400e;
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

    .code {
        display: inline-flex;
        align-items: center;
        gap: 0.3rem;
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

    .help-button {
        width: 1.15rem;
        height: 1.15rem;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border: 1px solid #d1d5db;
        border-radius: 999px;
        background: #fff;
        color: #6b7280;
        font: inherit;
        font-size: 0.72rem;
        font-weight: 700;
        line-height: 1;
        cursor: pointer;
    }

    .help-button:hover,
    .help-button[aria-expanded="true"] {
        color: #111827;
        border-color: #9ca3af;
    }

    .help-button:focus-visible {
        outline: 2px solid #2563eb;
        outline-offset: 1px;
    }

    .help-bubble {
        position: fixed;
        top: 0;
        left: 0;
        z-index: 20;
        visibility: hidden;
        width: min(17rem, calc(100vw - 1rem));
        padding: 0.5rem 0.65rem;
        border: 1px solid #d1d5db;
        border-radius: 3px;
        background: #fff;
        color: #374151;
        font-size: 0.75rem;
        line-height: 1.45;
        box-shadow: 0 6px 18px rgb(17 24 39 / 12%);
    }

    /* The attachment sets the side once it has computed the position. */
    .help-bubble[data-side] {
        visibility: visible;
    }

    .help-arrow {
        position: absolute;
        width: 12px;
        height: 12px;
        background: #fff;
        transform: rotate(45deg);
    }

    .help-bubble[data-side="bottom"] .help-arrow {
        top: -6px;
        border-top: 1px solid #d1d5db;
        border-left: 1px solid #d1d5db;
    }

    .help-bubble[data-side="top"] .help-arrow {
        bottom: -6px;
        border-bottom: 1px solid #d1d5db;
        border-right: 1px solid #d1d5db;
    }

    /* On a narrow screen the code group takes the whole row, so it moves to
       its own line. The separator before it would then dangle at the end of
       the owner line. */
    @media (max-width: 720px) {
        .code {
            width: 100%;
        }

        .code-separator {
            display: none;
        }
    }
</style>
