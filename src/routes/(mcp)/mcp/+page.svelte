<script>
    import { getLocale } from "#lib/paraglide/runtime.js";

    import PageEn from "./page.en.svelte";
    import PageFr from "./page.fr.svelte";

    let { data } = $props();

    const endpoint = $derived(`${data.origin}/mcp/readonly/`);

    const snippets = $derived({
        endpoint,
        opencodeConfig: JSON.stringify(
            {
                mcp: {
                    "bibliography-corpus": {
                        type: "remote",
                        url: endpoint,
                        enabled: true,
                        headers: {
                            Authorization: "Bearer YOUR_MCP_TOKEN",
                        },
                    },
                },
            },
            null,
            2,
        ),
        curlList: [
            `curl -s -X POST ${endpoint} \\`,
            '    -H "Authorization: Bearer YOUR_MCP_TOKEN" \\',
            '    -H "Content-Type: application/json" \\',
            '    -H "Accept: application/json, text/event-stream" \\',
            `    -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
        ].join("\n"),
        semanticSearchCall: [
            `curl -s -X POST ${endpoint} \\`,
            '    -H "Authorization: Bearer YOUR_MCP_TOKEN" \\',
            '    -H "Content-Type: application/json" \\',
            '    -H "Accept: application/json, text/event-stream" \\',
            `    -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"semanticSearch","arguments":{"query":"le principe de Condorcet","authors":"Thibaut Giraud","limit":1,"purpose":"Illustrer la documentation"}}}'`,
        ].join("\n"),
        semanticSearchResponse: JSON.stringify(
            {
                query: "le principe de Condorcet",
                filters: { authors: "Thibaut Giraud", title: null, kind: null },
                page: 1,
                total: 2,
                total_pages: 2,
                hybrid: true,
                semantic_error: null,
                semantic_diagnostics: {
                    corpus_vectors: 11292,
                    filtered_vectors: 52,
                    selection_total: 2,
                    corpus_total: 246,
                },
                next_step:
                    "Use readDocument with a returned nanoid to read more of a document, or " +
                    "readOnlySqlQuery for a returned passage, using its content_node_id and chunk_index. " +
                    "Do not select every chunk of a document.",
                documents: [
                    {
                        content_node_id: 189,
                        nanoid: "my1nmzqi10",
                        title: "LE PRINCIPE DE CONDORCET (1/2) Une norme démocratique - Grain de philo #9",
                        authors: ["Thibaut Giraud"],
                        original_published_date: "2017-05-24",
                        video_duration_seconds: 819,
                        source_url: "https://www.youtube.com/watch?v=hI89r4LqaCc",
                        kind: "document",
                        chunk_index: 0,
                        heading_path:
                            "LE PRINCIPE DE CONDORCET (1/2) Une norme démocratique - Grain de philo #9 > " +
                            "Le principe de Condorcet : une norme démocratique",
                        quote_kind: null,
                        quote_attribution: null,
                        excerpt:
                            "Aujourd'hui, nous allons parler d'une idée qui semble cruciale en démocratie : " +
                            "le principe de Condorcet…",
                        distance: 0.2318,
                        bm25_rank: 1,
                        vector_rank: 1,
                        rrf: 0.0328,
                    },
                ],
            },
            null,
            2,
        ),
        readDocumentCall: [
            `curl -s -X POST ${endpoint} \\`,
            '    -H "Authorization: Bearer YOUR_MCP_TOKEN" \\',
            '    -H "Content-Type: application/json" \\',
            '    -H "Accept: application/json, text/event-stream" \\',
            `    -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"readDocument","arguments":{"nanoid":"my1nmzqi10","maxCharacters":2000,"purpose":"Read the document"}}}'`,
        ].join("\n"),
        readDocumentResponse: [
            "<!-- readDocument nanoid=my1nmzqi10 offset=0 next_offset=2000 total_chars=12480 container=false video_duration_seconds=819 -->",
            "# LE PRINCIPE DE CONDORCET (1/2) Une norme démocratique - Grain de philo #9",
            "",
            "Aujourd'hui, nous allons parler d'une idée qui semble cruciale en démocratie : le principe de Condorcet…",
        ].join("\n"),
        listCollectionsCall: [
            `curl -s -X POST ${endpoint} \\`,
            '    -H "Authorization: Bearer YOUR_MCP_TOKEN" \\',
            '    -H "Content-Type: application/json" \\',
            '    -H "Accept: application/json, text/event-stream" \\',
            `    -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"listCollections","arguments":{"limit":10,"purpose":"List my collections"}}}'`,
        ].join("\n"),
        listCollectionsResponse: JSON.stringify(
            {
                collections: [
                    {
                        nanoid: "0obqvfa4xy",
                        slug: "philosophie-morale-transcriptions-de-mr-phi-et-science4all",
                        title: "Philosophie morale — transcriptions de Mr Phi et Science4All",
                        item_count: 39,
                        updated_at: "2026-12-10T00:05:47Z",
                        url: `${data.origin}/collections/0obqvfa4xy/philosophie-morale-transcriptions-de-mr-phi-et-science4all/`,
                    },
                ],
                limit: 10,
                offset: 0,
            },
            null,
            2,
        ),
        readCollectionCall: [
            `curl -s -X POST ${endpoint} \\`,
            '    -H "Authorization: Bearer YOUR_MCP_TOKEN" \\',
            '    -H "Content-Type: application/json" \\',
            '    -H "Accept: application/json, text/event-stream" \\',
            `    -d '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"readCollection","arguments":{"collection_slug":"philosophie-morale-transcriptions-de-mr-phi-et-science4all","maxCharacters":2000,"purpose":"Read the collection"}}}'`,
        ].join("\n"),
        readCollectionResponse: JSON.stringify(
            {
                collection: {
                    nanoid: "0obqvfa4xy",
                    slug: "philosophie-morale-transcriptions-de-mr-phi-et-science4all",
                    title: "Philosophie morale — transcriptions de Mr Phi et Science4All",
                    owner: "Alice Admin",
                    url: `${data.origin}/collections/0obqvfa4xy/philosophie-morale-transcriptions-de-mr-phi-et-science4all/`,
                },
                items: [
                    {
                        node_slug: "science-4-all/2017-04-17_le-principe-fondamental-de-la-politique-democratie-8",
                        nanoid: "glsuqkxmrl",
                        title: "Le principe fondamental de la politique",
                        authors: ["Lê Nguyên Hoang"],
                        kind: "document",
                        available: true,
                        url: `${data.origin}/documents/glsuqkxmrl/`,
                    },
                ],
                body_text:
                    "Cette collection regroupe la transcription des 39 vidéos de philosophie morale des chaînes " +
                    "YouTube de Lê Nguyên Hoang (Science4All) et de Thibaut Giraud (MrPhi), sur la période de 2016 à 2025.",
                offset: 0,
                next_offset: 2000,
                total_chars: 12480,
            },
            null,
            2,
        ),
        sqlExample: [
            "SELECT c.content_node_id,",
            "       n.title,",
            "       c.heading_path,",
            "       left(c.content, 500) AS excerpt,",
            "       c.embedding <=> vectorize('le principe de condorcet') AS distance",
            "  FROM content_chunks c",
            "  JOIN hierarchical_content_nodes n ON n.id = c.content_node_id",
            " WHERE c.embedding IS NOT NULL",
            `   AND c.embedding_model = '${data.embeddingModel ?? "voyage-4"}'`,
            "   AND c.embedding_strategy = 'standard'",
            " ORDER BY distance",
            " LIMIT 10;",
        ].join("\n"),
    });
</script>

{#if getLocale() === "fr"}
    <PageFr
        {data}
        {snippets}
    />
{:else}
    <PageEn
        {data}
        {snippets}
    />
{/if}
