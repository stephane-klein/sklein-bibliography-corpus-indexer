<script>
    import { m } from "#lib/paraglide/messages.js";
    import { formatFileSize } from "#lib/shared/format-file-size.js";

    let { data } = $props();

    const file = $derived(data.file);
</script>

<svelte:head>
    <title>{file.file_name} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-10">
    <a
        href="/documents/{data.node.nanoid}/"
        class="text-sm text-blue-600 no-underline hover:underline"
    >
        ← {m.documents_source_view_back()}
    </a>

    <div class="mt-4 mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 class="text-xl font-bold">{file.file_name}</h1>
        <span class="text-sm text-gray-500">PDF · {formatFileSize(file.byte_size)}</span>
        <a
            href="/documents/{data.node.nanoid}/source-files/{file.id}/"
            class="text-sm text-blue-600 no-underline hover:underline"
            download={file.file_name}
        >
            {m.documents_source_files_download()}
        </a>
    </div>

    <p class="text-sm text-gray-500 mb-4">{data.node.title}</p>

    <iframe
        src="/documents/{data.node.nanoid}/source-files/{file.id}/?inline=1"
        title={file.file_name}
        class="source-frame"
    ></iframe>
</main>

<style>
    .source-frame {
        width: 100%;
        height: 78vh;
        border: 1px solid #ddd;
        background: #fff;
    }
</style>
