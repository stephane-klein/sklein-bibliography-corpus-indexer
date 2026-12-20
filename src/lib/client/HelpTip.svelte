<script>
    import { createFloating, flip, offset, shift } from "svelte-floating-attach";

    let { id, label, text } = $props();

    let open = $state(false);
    let side = $state(null);
    let box = $state(null);
    let button = $state(null);

    const { ref: trigger, content: helpContent, arrow, arrowMiddleware } = createFloating();

    function place({ placement }) {
        side = placement.split("-")[0];
    }

    function close() {
        open = false;
        side = null;
    }

    function toggle() {
        if (open) {
            close();
            return;
        }

        open = true;
    }

    $effect(() => {
        if (!open) return;

        function closeOutside(event) {
            if (box?.contains(event.target)) return;
            close();
        }

        function closeOnEscape(event) {
            if (event.key !== "Escape") return;
            close();
            button?.focus();
        }

        document.addEventListener("click", closeOutside);
        window.addEventListener("keydown", closeOnEscape);

        return () => {
            document.removeEventListener("click", closeOutside);
            window.removeEventListener("keydown", closeOnEscape);
        };
    });
</script>

<span
    class="help-tip"
    bind:this={box}
>
    <button
        type="button"
        class="help-button"
        bind:this={button}
        {@attach trigger}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onclick={toggle}
    >
        ?
    </button>
    {#if open}
        <div
            class="help-bubble"
            {id}
            role="note"
            data-side={side}
            {@attach helpContent({
                placement: "bottom",
                strategy: "fixed",
                middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 }), arrowMiddleware({ padding: 6 })],
                onComputed: place,
            })}
        >
            {text}
            <span
                class="help-arrow"
                {@attach arrow}
            ></span>
        </div>
    {/if}
</span>

<style>
    .help-tip {
        display: inline-flex;
        align-items: center;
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
</style>
