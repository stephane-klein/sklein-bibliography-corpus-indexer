<script>
    import { m } from "#lib/paraglide/messages.js";
    import { getImport } from "./_components/import.remote.js";
    import ImportDetailView from "./_components/ImportDetailView.svelte";

    let { data } = $props();

    const detail = $derived.by(() => getImport(data.importId));
    const currentDetail = $derived(detail.ready ? detail.current : data.initialImport);
</script>

<svelte:head>
    <title>{m.admin_imports_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <p class="mb-3 text-sm">
        <a
            class="text-blue-700 no-underline hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
            href="/admin/imports/"
        >
            ← {m.admin_import_back()}
        </a>
    </p>

    {#if detail.error}
        <div
            class="rounded-sm border border-red-200 bg-red-50 px-3 py-2.5"
            role="alert"
        >
            <p class="text-sm text-red-800">{m.admin_import_load_error()}</p>
            <button
                class="mt-2 cursor-pointer rounded-sm border border-red-300 bg-white px-2.5 py-1 text-xs font-semibold text-red-800 hover:bg-red-100"
                type="button"
                onclick={() => detail.reconnect()}
            >
                {m.admin_import_live_reconnect()}
            </button>
        </div>
    {:else if currentDetail === null}
        <h1 class="text-xl font-bold">{m.admin_import_not_found_title()}</h1>
        <p class="mt-2 text-sm text-gray-600">{m.admin_import_not_found_body()}</p>
    {:else}
        <ImportDetailView
            document={currentDetail}
            connected={detail.connected}
            onreconnect={() => detail.reconnect()}
        />
    {/if}
</main>
