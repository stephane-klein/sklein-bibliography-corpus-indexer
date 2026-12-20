<script>
    import { m } from "#lib/paraglide/messages.js";
    import CollectionDraftBadge from "#lib/client/CollectionDraftBadge.svelte";

    let { data } = $props();
</script>

<svelte:head>
    <title>{m.collections_index_title()} — {m.app_name()}</title>
</svelte:head>

<main class="page px-5 pt-7 pb-16">
    <h1 class="text-2xl font-bold mb-2 tracking-tight">{m.collections_index_title()}</h1>
    <p class="text-gray-500 mb-6 max-w-3xl">
        {m.collections_index_subtitle()}<a
            href="/documents/"
            class="text-blue-600 no-underline hover:underline"
        >
            {m.collections_index_documents_link()}
        </a>{m.collections_index_subtitle_after_documents()}
    </p>

    {#if data.collections.length === 0}
        <p class="text-gray-500">{m.collections_index_empty()}</p>
    {:else}
        <ul class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 list-none p-0 m-0">
            {#each data.collections as collection (collection.nanoid)}
                <li>
                    <a
                        href={`/collections/${collection.nanoid}/${collection.slug}/`}
                        class="block h-full border border-gray-300 bg-white rounded-sm p-4 no-underline hover:border-blue-600"
                    >
                        <div class="flex flex-wrap items-center gap-2">
                            <h2 class="text-base font-semibold text-gray-900 m-0">{collection.title}</h2>
                            {#if collection.draft}
                                <CollectionDraftBadge />
                            {/if}
                        </div>
                        <p class="text-sm text-gray-500 mt-1 mb-0">
                            {m.collections_index_owner({ name: collection.owner_display_name })}
                        </p>
                        <p class="text-sm text-gray-500 mt-3 mb-0">
                            {m.collections_index_item_count({ count: collection.item_count })}
                        </p>
                        <p class="text-xs text-gray-500 mt-1 mb-0">
                            {m.collection_created({ date: collection.created_label })}
                            ·
                            {m.collection_updated({ date: collection.updated_label })}
                        </p>
                    </a>
                </li>
            {/each}
        </ul>

        {#if data.totalPages > 1}
            <nav class="mt-8 flex items-center gap-3 text-sm text-gray-600">
                {#if data.page > 1}
                    <a
                        href={`/collections/?page=${data.page - 1}`}
                        class="text-blue-600 no-underline hover:underline"
                    >
                        {m.collections_index_previous()}
                    </a>
                {/if}
                <span>{m.collections_index_page({ page: data.page, total: data.totalPages })}</span>
                {#if data.page < data.totalPages}
                    <a
                        href={`/collections/?page=${data.page + 1}`}
                        class="text-blue-600 no-underline hover:underline"
                    >
                        {m.collections_index_next()}
                    </a>
                {/if}
            </nav>
        {/if}
    {/if}
</main>
