<script>
    import { onDestroy } from "svelte";
    import { m } from "#lib/paraglide/messages.js";
    import { DOCUMENT_COPY_FORMATS, formatDocumentsCopy } from "#lib/shared/documents-copy.js";

    let { documents, onClear } = $props();

    let copiedFormat = $state(null);
    let copyFailed = $state(false);
    let copiedTimer = null;

    const formatLabels = {
        json: () => m.documents_copy_format_json(),
        yaml: () => m.documents_copy_format_yaml(),
        tsv: () => m.documents_copy_format_tsv(),
        "md-items": () => m.documents_copy_format_md_items(),
        "md-table": () => m.documents_copy_format_md_table(),
    };

    async function copySelected(format) {
        const text = formatDocumentsCopy(documents, format, window.location.origin);

        try {
            await navigator.clipboard.writeText(text);
            copyFailed = false;
            copiedFormat = format;
        } catch {
            copiedFormat = null;
            copyFailed = true;
        }

        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => {
            copiedFormat = null;
            copyFailed = false;
        }, 2000);
    }

    onDestroy(() => clearTimeout(copiedTimer));
</script>

<div
    class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-blue-100 bg-blue-50 px-3 py-1.5 text-xs"
>
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-blue-800">
        <strong class="font-semibold">{m.documents_selection_count({ count: documents.length })}</strong>
        <span
            class="text-blue-200"
            aria-hidden="true"
        >
            ·
        </span>
        <button
            type="button"
            onclick={onClear}
            class="cursor-pointer border-0 bg-transparent p-0 font-inherit text-xs text-blue-600 underline underline-offset-2 hover:text-blue-800"
        >
            {m.documents_selection_clear()}
        </button>
    </div>
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span class="text-gray-600">{m.documents_copy_selected_label()}</span>
        {#if copiedFormat}
            <span
                class="font-semibold text-green-600"
                role="status"
            >
                {m.documents_copy_copied({ format: formatLabels[copiedFormat]() })}
            </span>
        {:else if copyFailed}
            <span
                class="font-semibold text-red-600"
                role="alert"
            >
                {m.documents_copy_failed()}
            </span>
        {:else}
            {#each DOCUMENT_COPY_FORMATS as format, index (format)}
                {#if index > 0}<span
                        class="text-gray-300"
                        aria-hidden="true"
                    >
                        |
                    </span>{/if}
                <button
                    type="button"
                    onclick={() => copySelected(format)}
                    class="cursor-pointer border-0 bg-transparent p-0 font-inherit text-xs text-blue-600 underline underline-offset-2 hover:text-blue-800"
                >
                    {formatLabels[format]()}
                </button>
            {/each}
        {/if}
    </div>
</div>
