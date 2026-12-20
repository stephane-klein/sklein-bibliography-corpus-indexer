<script>
    import { m } from "#lib/paraglide/messages.js";
    import PageBody from "#lib/client/PageBody.svelte";
    import CollectionIdentity from "../_components/CollectionIdentity.svelte";

    let { data } = $props();

    // The body is injected HTML, so its script cannot be a <script> element in
    // the markup. Load the collection script once the body is in the DOM, and
    // swap it when the reader opens another collection.
    $effect(() => {
        if (!data.collection.has_script) {
            return;
        }

        const script = document.createElement("script");
        script.src = `/collections/${data.collection.nanoid}/script.js`;
        document.body.append(script);

        return () => {
            script.remove();
        };
    });
</script>

<svelte:head>
    <title>{data.collection.title} — {m.app_name()}</title>
</svelte:head>

<PageBody
    title={data.collection.title}
    html={data.collection.body_html}
    wide
>
    {#snippet beforeTitle()}
        <a
            class="collection-back"
            href="/collections/"
        >
            ← {m.collection_back_to_list()}
        </a>
    {/snippet}
    {#snippet meta()}
        <CollectionIdentity
            nanoid={data.collection.nanoid}
            ownerName={data.collection.owner_display_name}
            draft={data.collection.draft}
            visibility={data.collection.visibility}
            isOwner={data.collection.is_owner}
            sharedWith={data.collection.shared_with}
            createdLabel={data.createdLabel}
            updatedLabel={data.updatedLabel}
        />
    {/snippet}
</PageBody>

<style>
    .collection-back {
        display: inline-block;
        margin: 0 0 0.9rem;
        font-size: 0.8rem;
    }
</style>
