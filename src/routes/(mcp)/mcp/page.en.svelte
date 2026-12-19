<script>
    let { data, snippets } = $props();

    const title = "MCP read-only server";
    const codeClass = "bg-gray-100 px-1 py-0.5 rounded-sm";
</script>

<svelte:head>
    <title>{title}</title>
</svelte:head>

<main class="doc">
    <h1>{title}</h1>

    <p class="mb-2">
        The service exposes a
        <a
            href="https://modelcontextprotocol.io/"
            class="text-blue-600 hover:underline"
        >
            Model Context Protocol
        </a>
        (MCP) server that lets an AI agent read the bibliography corpus and browse the user's collections. The agent searches
        for a relevant passage by meaning, reads the source document, and uses that text to answer. The corpus then serves
        as the document base for a
        <a
            href="https://en.wikipedia.org/wiki/Retrieval-augmented_generation"
            class="text-blue-600 hover:underline"
        >
            RAG
        </a>
        (Retrieval-Augmented Generation). The server is available at
        <code class={codeClass}>{snippets.endpoint}</code>.
    </p>

    <nav
        aria-label="On this page"
        class="doc-toc"
    >
        <p>On this page</p>
        <ul>
            <li>
                <a href="#connection">How to connect your AI agent to this MCP server?</a>
                <ul>
                    <li><a href="#claude-desktop">Instructions for Claude Desktop</a></li>
                    <li><a href="#chatgpt">Instructions for ChatGPT</a></li>
                    <li>
                        <a href="#api-token">Instructions for a generic connection with an API token</a>
                    </li>
                    <li><a href="#opencode">Instructions for OpenCode</a></li>
                    <li><a href="#technical-details">Technical details</a></li>
                </ul>
            </li>
            <li>
                <a href="#tools">Tools provided by the MCP server</a>
                <ul>
                    <li><a href="#semanticsearch">semanticSearch</a></li>
                    <li><a href="#readdocument">readDocument</a></li>
                    <li><a href="#listcollections">listCollections</a></li>
                    <li><a href="#readcollection">readCollection</a></li>
                    <li><a href="#readonlysqlquery">readOnlySqlQuery</a></li>
                </ul>
            </li>
        </ul>
    </nav>

    <section>
        <h2 id="connection">How to connect your AI agent to this MCP server?</h2>

        <p class="mb-2">The server accepts OAuth 2.1 or an API token. Choose your client below.</p>

        <h3 id="claude-desktop">Instructions for Claude Desktop</h3>

        <p class="mb-2">
            In Claude Desktop, open Settings → Connectors → Add custom connector and enter the URL
            <code class={codeClass}>{snippets.endpoint}</code>. Then add a static header
            <code class={codeClass}>Authorization</code> with the value
            <code class={codeClass}>Bearer &lt;your token&gt;</code>.
        </p>

        <h3 id="chatgpt">Instructions for ChatGPT</h3>

        <p class="mb-2">
            For ChatGPT, open Plugins, add a custom MCP server, enter
            <code class={codeClass}>{snippets.endpoint}</code> and choose OAuth. Keep the trailing slash. ChatGPT
            discovers the OAuth metadata at
            <code class={codeClass}>{`${data.origin}/.well-known/oauth-protected-resource/mcp/readonly`}</code>.
        </p>

        <h3 id="api-token">Instructions for a generic connection with an API token</h3>

        <p class="mb-2">
            For an MCP client that accepts a static header, create a token at
            <a
                href="/mcp/tokens/"
                class="text-blue-600 hover:underline"
            >
                /mcp/tokens/
            </a>
            and send the <code class={codeClass}>Authorization: Bearer &lt;token&gt;</code> header.
        </p>

        <p class="mb-2">List the tools:</p>

        <pre class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.curlList}</pre>

        <h3 id="opencode">Instructions for OpenCode</h3>

        <p class="mb-2">Add this to your opencode.jsonc:</p>

        <pre class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.opencodeConfig}</pre>

        <h3 id="technical-details">Technical details</h3>

        <p class="mb-2">
            The server is available at <code class={codeClass}>{snippets.endpoint}</code>. Use the trailing slash: the
            OAuth resource identifier is /mcp/readonly/. The endpoint also answers without the slash.
        </p>

        <p class="mb-2">
            The endpoint accepts two kinds of Bearer credentials. It does not accept the browser session cookie.
        </p>

        <ul class="list-disc pl-5 mb-3">
            <li>
                <strong>OAuth 2.1</strong>: ChatGPT, Claude.ai and other MCP clients that discover an authorization
                server. The client registers itself, opens the consent page, and receives an access token. The user does
                not copy a token.
            </li>
            <li>
                <strong>API token</strong>: OpenCode, Claude Code and clients that send a static
                <code class={codeClass}>Authorization: Bearer &lt;token&gt;</code> header.
            </li>
        </ul>

        <p class="mb-3">
            The OAuth scope is <code class={codeClass}>mcp:read</code>: search the corpus, read documents, read
            collections and run read-only SQL. A user can revoke an OAuth access at
            <a
                href="/mcp/connections/"
                class="text-blue-600 hover:underline"
            >
                /mcp/connections/
            </a>.
        </p>
    </section>

    <section>
        <h2 id="tools">Tools provided by the MCP server</h2>

        <p>This MCP server exposes five tools:</p>

        <table class="my-4 text-sm">
            <thead>
                <tr class="text-left border-b border-gray-300">
                    <th class="pr-4 py-1">Tool</th>
                    <th class="py-1">Description</th>
                </tr>
            </thead>
            <tbody>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">semanticSearch</td>
                    <td class="py-1">
                        Search by meaning with BM25 + vector fusion; returns the best passage per document with
                        identifiers for a follow-up SQL query.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">readDocument</td>
                    <td class="py-1">
                        Read one content node as Markdown, in pages, by
                        <code class={codeClass}>nanoid</code>. A container returns its section outline.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">listCollections</td>
                    <td class="py-1">
                        Lists the token owner's collections, with their <code class={codeClass}>nanoid</code>, slug,
                        title, item count and URL.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">readCollection</td>
                    <td class="py-1">
                        Reads one collection by reference: its title, its owner, its document list and its body
                        converted to text, in pages.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">readOnlySqlQuery</td>
                    <td class="py-1">
                        Execute one read-only SQL statement (SELECT, WITH ... SELECT or EXPLAIN SELECT) against the
                        corpus. Accepts the virtual
                        <code class={codeClass}>vectorize()</code> function for vector search.
                    </td>
                </tr>
            </tbody>
        </table>
    </section>

    <section>
        <h3 id="semanticsearch">semanticSearch</h3>

        <p class="mb-2">
            <code class={codeClass}>semanticSearch</code> searches the corpus by meaning. It runs a BM25 search over documents
            and a vector search over passages, then it fuses both rankings. It returns the best passage of each document.
        </p>

        <p class="mb-2">The tool runs a fixed query with the application role. It does not accept SQL.</p>

        <h4>Parameters</h4>

        <table class="my-4 text-sm">
            <thead>
                <tr class="text-left border-b border-gray-300">
                    <th class="pr-4 py-1">Parameter</th>
                    <th class="pr-4 py-1">Required</th>
                    <th class="py-1">Description</th>
                </tr>
            </thead>
            <tbody>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">query</td>
                    <td class="pr-4 py-1">yes</td>
                    <td class="py-1">Natural language question or keywords, at most 2000 characters.</td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">purpose</td>
                    <td class="pr-4 py-1">yes</td>
                    <td class="py-1">
                        Reason for the call, at most 400 characters. The server writes it to the access log.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">authors</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        One string or an array of strings. All words must match, ignoring accents and case.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">title</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">Title words. All words must match.</td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">kind</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        <code class={codeClass}>book</code> or <code class={codeClass}>document</code>. Without this
                        filter, the tool searches both.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_nanoid</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        Collection identifier, as returned by <code class={codeClass}>listCollections</code>.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_slug</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        Slug of a collection owned by the token user. For another owner's collection, use the
                        <code class={codeClass}>nanoid</code> or the URL.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_url</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        URL of the form <code class={codeClass}>/collections/&lt;nanoid&gt;/&lt;slug&gt;/</code>.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">page</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">Page number, 1 by default.</td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">limit</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">Documents per page, 10 by default, 20 at most.</td>
                </tr>
                <tr>
                    <td class="pr-4 py-1 font-mono">maxCharacters</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        Maximum response size, {data.defaultMaxOutputChars} characters by default, {data.maxOutputChars}
                        at most. Beyond that, the server truncates the text and says so.
                    </td>
                </tr>
            </tbody>
        </table>

        <p class="mb-2 text-sm text-gray-600">
            Provide at most one of the three collection references. The <code class={codeClass}>nanoid</code> and the
            URL are global; the slug resolves for the token owner. When a collection limits the search, the response
            carries the detail in <code class={codeClass}>filters.collection</code>.
        </p>

        <h4>Response</h4>

        <p class="mb-2">
            If the embedding provider is unavailable, the tool falls back to BM25 and returns
            <code class={codeClass}>semantic_error: "unavailable"</code>. The call still succeeds.
        </p>

        <h4>Example</h4>

        <p class="mb-2">Call:</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.semanticSearchCall}</pre>

        <p class="mb-2">Response:</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.semanticSearchResponse}</pre>
    </section>

    <section>
        <h3 id="readdocument">readDocument</h3>

        <p class="mb-2">
            <code class={codeClass}>readDocument</code> reads one content node as Markdown, by
            <code class={codeClass}>nanoid</code>. It returns one page at a time and a
            <code class={codeClass}>next_offset</code>. It uses the reader role and does not accept SQL.
        </p>

        <h4>Parameters</h4>

        <table class="my-4 text-sm">
            <thead>
                <tr class="text-left border-b border-gray-300">
                    <th class="pr-4 py-1">Parameter</th>
                    <th class="pr-4 py-1">Required</th>
                    <th class="py-1">Description</th>
                </tr>
            </thead>
            <tbody>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">nanoid</td>
                    <td class="pr-4 py-1">yes</td>
                    <td class="py-1">
                        The node identifier, as returned by <code class={codeClass}>semanticSearch</code>.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">purpose</td>
                    <td class="pr-4 py-1">yes</td>
                    <td class="py-1">
                        Reason for the call, at most 400 characters. The server writes it to the access log.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">offset</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        Character offset in the Markdown, 0 by default. Use the
                        <code class={codeClass}>next_offset</code> from the previous page.
                    </td>
                </tr>
                <tr>
                    <td class="pr-4 py-1 font-mono">maxCharacters</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        Page size, {data.defaultMaxOutputChars} characters by default, {data.maxOutputChars} at most.
                    </td>
                </tr>
            </tbody>
        </table>

        <h4>Response</h4>

        <p class="mb-2">
            The text is raw Markdown. Its first line is an HTML comment with the pagination metadata. When
            <code class={codeClass}>next_offset</code> is not <code class={codeClass}>null</code>, call the tool again
            with that value.
        </p>

        <p class="mb-2">
            A container, a book or a part, has no text of its own. The tool returns a table of its sections, with their
            <code class={codeClass}>nanoid</code>, title, size and token count. Read a section with a second
            <code class={codeClass}>readDocument</code> call.
        </p>

        <h4>Example</h4>

        <p class="mb-2">Call:</p>

        <pre class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.readDocumentCall}</pre>

        <p class="mb-2">Response:</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.readDocumentResponse}</pre>
    </section>

    <section>
        <h3 id="listcollections">listCollections</h3>

        <p class="mb-2">
            <code class={codeClass}>listCollections</code> lists the collections owned by the token user. Each entry
            carries its <code class={codeClass}>nanoid</code>, slug, title, item count and URL. Use one of those
            references with <code class={codeClass}>semanticSearch</code> or
            <code class={codeClass}>readCollection</code>.
        </p>

        <h4>Parameters</h4>

        <table class="my-4 text-sm">
            <thead>
                <tr class="text-left border-b border-gray-300">
                    <th class="pr-4 py-1">Parameter</th>
                    <th class="pr-4 py-1">Required</th>
                    <th class="py-1">Description</th>
                </tr>
            </thead>
            <tbody>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">limit</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">Collections per page, 50 by default, 200 at most.</td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">offset</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">Offset in the list, 0 by default.</td>
                </tr>
                <tr>
                    <td class="pr-4 py-1 font-mono">purpose</td>
                    <td class="pr-4 py-1">yes</td>
                    <td class="py-1">
                        Reason for the call, at most 400 characters. The server writes it to the access log.
                    </td>
                </tr>
            </tbody>
        </table>

        <h4>Response</h4>

        <p class="mb-2">
            The response holds <code class={codeClass}>collections</code>, then the
            <code class={codeClass}>limit</code> and <code class={codeClass}>offset</code> of the call. When the list is
            full, more collections may exist: raise <code class={codeClass}>offset</code>.
        </p>

        <h4>Example</h4>

        <p class="mb-2">Call:</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.listCollectionsCall}</pre>

        <p class="mb-2">Response:</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.listCollectionsResponse}</pre>
    </section>

    <section>
        <h3 id="readcollection">readCollection</h3>

        <p class="mb-2">
            <code class={codeClass}>readCollection</code> reads one collection from a single reference:
            <code class={codeClass}>collection_nanoid</code>, <code class={codeClass}>collection_slug</code> or
            <code class={codeClass}>collection_url</code>. It returns the collection, its document list and its body
            converted to text, in pages.
        </p>

        <p class="mb-2">
            A document removed from the corpus keeps its slug and carries
            <code class={codeClass}>available: false</code>.
        </p>

        <h4>Parameters</h4>

        <table class="my-4 text-sm">
            <thead>
                <tr class="text-left border-b border-gray-300">
                    <th class="pr-4 py-1">Parameter</th>
                    <th class="pr-4 py-1">Required</th>
                    <th class="py-1">Description</th>
                </tr>
            </thead>
            <tbody>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_nanoid</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        Collection identifier, as returned by <code class={codeClass}>listCollections</code>.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_slug</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">Slug of a collection owned by the token user.</td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_url</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        URL of the form <code class={codeClass}>/collections/&lt;nanoid&gt;/&lt;slug&gt;/</code>.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">offset</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        Character offset in the body, 0 by default. Use the
                        <code class={codeClass}>next_offset</code> from the previous page.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">maxCharacters</td>
                    <td class="pr-4 py-1">no</td>
                    <td class="py-1">
                        Page size, {data.defaultMaxOutputChars} characters by default, {data.maxOutputChars} at most.
                    </td>
                </tr>
                <tr>
                    <td class="pr-4 py-1 font-mono">purpose</td>
                    <td class="pr-4 py-1">yes</td>
                    <td class="py-1">
                        Reason for the call, at most 400 characters. The server writes it to the access log.
                    </td>
                </tr>
            </tbody>
        </table>

        <h4>Response</h4>

        <p class="mb-2">
            The body is plain text, extracted from the semantic HTML of the page. When
            <code class={codeClass}>next_offset</code> is not <code class={codeClass}>null</code>, call the tool again
            with that value to read the rest.
        </p>

        <h4>Example</h4>

        <p class="mb-2">Call:</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.readCollectionCall}</pre>

        <p class="mb-2">Response:</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.readCollectionResponse}</pre>
    </section>

    <section>
        <h3 id="readonlysqlquery">readOnlySqlQuery</h3>

        <section>
            <h4>Read-only SQL access by design</h4>

            <p class="mb-2">SQL access is read-only through two mechanisms:</p>

            <ul class="list-disc pl-6 mb-2">
                <li>
                    Database role: queries run as the dedicated PostgreSQL role
                    <code class={codeClass}>{data.readerRole}</code>, with SELECT on the corpus tables and nothing else.
                </li>
                <li>
                    Transaction: every query runs inside a READ ONLY transaction with a 10-second statement timeout.
                </li>
            </ul>
        </section>

        <section>
            <h4>Vector search with readOnlySqlQuery</h4>

            <p class="mb-2">
                It is possible to generate embeddings directly in SQL with the
                <code class={codeClass}>vectorize('some text')</code> function, which enables semantic searches.
            </p>

            <p class="mb-2">
                The argument of <code class={codeClass}>vectorize</code> must be one string literal. Column references
                and expressions are rejected. A query can use at most {data.maxTexts} distinct texts, with at most
                {data.maxChars} characters each.
            </p>

            <p class="mb-2">
                The server generates embeddings with the query model
                <code class={codeClass}>voyage-4-lite</code> from
                <a
                    href="https://docs.voyageai.com/docs/embeddings"
                    class="text-blue-600 hover:underline"
                >
                    Voyage AI
                </a>.
            </p>

            <p class="mb-2">Example:</p>

            <pre class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.sqlExample}</pre>
        </section>

        <h4>Available tables</h4>

        {#if data.schema}
            <pre class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{data.schema}</pre>
        {:else}
            <p class="mb-4 text-sm text-gray-500 italic">
                The schema is unavailable because the MCP reader role is not configured.
            </p>
        {/if}
    </section>
</main>
