<script>
    import { m } from "#lib/paraglide/messages.js";
    import { formatFileSize } from "#lib/shared/format-file-size.js";

    let { data } = $props();

    const STAGE_KEYS = {
        metadata: "admin_import_stage_metadata",
        toc_review: "admin_import_stage_toc_review",
        markdown: "admin_import_stage_markdown",
        markdown_clean: "admin_import_stage_markdown_clean",
        chunks: "admin_import_stage_chunks",
        embeddings: "admin_import_stage_embeddings",
        index: "admin_import_stage_index",
    };

    const artifact = $derived(data.artifact);
    const stageLabel = $derived(m[STAGE_KEYS[artifact.stage] ?? "admin_import_stage_metadata"]());
</script>

<svelte:head>
    <title>{artifact.fileName} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <p class="mb-3 text-sm">
        <a
            class="text-blue-700 no-underline hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
            href={`/admin/imports/${artifact.importId}/`}
        >
            ← {m.admin_import_artifact_preview_back()}
        </a>
    </p>

    <h1 class="text-xl font-bold break-all">{artifact.fileName}</h1>
    <p class="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-sm text-gray-500">
        <span>{stageLabel}</span>
        <span aria-hidden="true">·</span>
        <code class="font-mono text-xs break-all">{artifact.relativePath}</code>
        <span aria-hidden="true">·</span>
        <span>{formatFileSize(artifact.size)}</span>
    </p>

    <p class="mt-3 mb-4 text-sm">
        <a
            class="text-blue-700 underline hover:text-blue-900"
            href={artifact.downloadUrl}
            download
        >
            {m.admin_import_artifact_preview_download()}
        </a>
    </p>

    {#if data.issue === "too_large"}
        <p
            class="rounded-sm border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
            role="status"
        >
            {m.admin_import_artifact_preview_too_large({ limit: formatFileSize(data.maxPreviewBytes) })}
        </p>
    {:else if data.issue === "invalid_utf8"}
        <p
            class="rounded-sm border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
            role="status"
        >
            {m.admin_import_artifact_preview_invalid_utf8()}
        </p>
    {:else}
        {#if data.jsonInvalid}
            <p
                class="mb-3 rounded-sm border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
                role="status"
            >
                {m.admin_import_artifact_preview_invalid_json()}
            </p>
        {/if}
        <pre
            class="max-h-[75vh] overflow-auto rounded-sm border border-gray-200 bg-gray-50 p-3 font-mono text-xs leading-relaxed text-gray-800 whitespace-pre tab-size-2">{data.content}</pre>
    {/if}
</main>
