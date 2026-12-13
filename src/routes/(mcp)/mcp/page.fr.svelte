<script>
    let { data, snippets } = $props();

    const title = "Serveur MCP en lecture seule";
    const codeClass = "bg-gray-100 px-1 py-0.5 rounded-sm";
</script>

<svelte:head>
    <title>{title}</title>
</svelte:head>

<main class="doc">
    <h1>{title}</h1>

    <p class="mb-2">
        <em>Sklein Bibliography Corpus Indexer</em> expose un serveur
        <a
            href="https://modelcontextprotocol.io/"
            class="text-blue-600 hover:underline">Model Context Protocol</a
        >
        (MCP) qui permet à un agent IA de lire le corpus bibliographique et de parcourir les collections de l'utilisateur.
        Il est disponible à l'adresse <code class={codeClass}>{snippets.endpoint}</code>.
    </p>

    <nav
        aria-label="Sur cette page"
        class="doc-toc"
    >
        <p>Sur cette page</p>
        <ul>
            <li><a href="#authentification">Authentification</a></li>
            <li><a href="#outils">Outils</a></li>
            <li><a href="#semanticsearch">semanticSearch</a></li>
            <li><a href="#readdocument">readDocument</a></li>
            <li><a href="#listcollections">listCollections</a></li>
            <li><a href="#readcollection">readCollection</a></li>
            <li><a href="#readonlysqlquery">readOnlySqlQuery</a></li>
            <li><a href="#utilisation">Utilisation</a></li>
            <li><a href="#configuration">Configuration dans un Harness</a></li>
        </ul>
    </nav>

    <section>
        <h2 id="authentification">Authentification</h2>

        <p class="mb-2">
            L'endpoint accepte deux sortes d'identifiants Bearer. Il n'accepte pas le cookie de session du navigateur.
        </p>

        <ul class="list-disc pl-5 mb-3">
            <li>
                <strong>OAuth 2.1</strong> : ChatGPT, Claude.ai et les autres clients MCP qui savent découvrir un serveur
                d'autorisation. Le client s'enregistre, ouvre la page de consentement et reçoit un jeton d'accès. L'utilisateur
                ne copie aucun jeton.
            </li>
            <li>
                <strong>Jeton API</strong> : OpenCode, Claude Code et les clients qui envoient un en-tête statique
                <code class={codeClass}>Authorization: Bearer &lt;jeton&gt;</code>. Créez un jeton sur
                <a
                    href="/my/tokens/"
                    class="text-blue-600 hover:underline">/my/tokens/</a
                >.
            </li>
        </ul>

        <p class="mb-2">
            Pour ChatGPT, ouvrez Plugins, ajoutez un serveur MCP personnalisé, saisissez
            <code class={codeClass}>{snippets.endpoint}</code> et choisissez OAuth. Conservez le slash final. ChatGPT
            découvre les métadonnées OAuth à l'adresse
            <code class={codeClass}>{`${data.origin}/.well-known/oauth-protected-resource/mcp/readonly`}</code>. Les
            serveurs MCP personnalisés de ChatGPT demandent un espace Business ou Enterprise.
        </p>

        <p class="mb-3">
            Le scope OAuth est <code class={codeClass}>mcp:read</code> : rechercher dans le corpus, lire des documents,
            lire des collections et exécuter du SQL en lecture seule. L'utilisateur peut révoquer un accès OAuth sur
            <a
                href="/my/connections/"
                class="text-blue-600 hover:underline">/my/connections/</a
            >.
        </p>
    </section>

    <section>
        <h2 id="outils">Outils</h2>

        <p>Ce serveur MCP expose cinq outils :</p>

        <table class="my-4 text-sm">
            <thead>
                <tr class="text-left border-b border-gray-300">
                    <th class="pr-4 py-1">Outil</th>
                    <th class="py-1">Description</th>
                </tr>
            </thead>
            <tbody>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">semanticSearch</td>
                    <td class="py-1">
                        Recherche par sens avec fusion BM25 + vecteur ; renvoie le meilleur passage par document avec
                        les identifiants pour une requête SQL de suivi.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">readDocument</td>
                    <td class="py-1">
                        Lit un nœud du corpus en Markdown, par pages, à partir de son
                        <code class={codeClass}>nanoid</code>. Un conteneur renvoie la liste de ses sections.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">listCollections</td>
                    <td class="py-1">
                        Liste les collections du propriétaire du jeton, avec leur <code class={codeClass}>nanoid</code>,
                        leur slug, leur titre, leur nombre d'éléments et leur URL.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">readCollection</td>
                    <td class="py-1">
                        Lit une collection par référence : son titre, son propriétaire, la liste de ses documents et son
                        corps converti en texte, par pages.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">readOnlySqlQuery</td>
                    <td class="py-1">
                        Exécute une instruction SQL en lecture seule (SELECT, WITH ... SELECT ou EXPLAIN SELECT) sur le
                        corpus. Accepte la fonction virtuelle
                        <code class={codeClass}>vectorize()</code> pour la recherche vectorielle.
                    </td>
                </tr>
            </tbody>
        </table>
    </section>

    <section>
        <h2 id="semanticsearch">semanticSearch</h2>

        <p class="mb-2">
            <code class={codeClass}>semanticSearch</code> cherche dans le corpus par le sens. Il lance une recherche BM25
            sur les documents et une recherche vectorielle sur les passages, puis il fusionne les deux classements. Il renvoie
            le meilleur passage de chaque document.
        </p>

        <p class="mb-2">L'outil exécute une requête fixe avec le rôle applicatif. Il n'accepte pas de SQL.</p>

        <h3>Paramètres</h3>

        <table class="my-4 text-sm">
            <thead>
                <tr class="text-left border-b border-gray-300">
                    <th class="pr-4 py-1">Paramètre</th>
                    <th class="pr-4 py-1">Requis</th>
                    <th class="py-1">Description</th>
                </tr>
            </thead>
            <tbody>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">query</td>
                    <td class="pr-4 py-1">oui</td>
                    <td class="py-1">Question en langage naturel ou mots-clés, 2000 caractères au plus.</td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">purpose</td>
                    <td class="pr-4 py-1">oui</td>
                    <td class="py-1">
                        Raison de l'appel, 400 caractères au plus. Le serveur l'écrit dans le journal d'accès.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">authors</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        Une chaîne ou un tableau de chaînes. Tous les mots doivent correspondre, sans tenir compte des
                        accents ni de la casse.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">title</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">Mots du titre. Tous les mots doivent correspondre.</td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">kind</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        <code class={codeClass}>book</code> ou <code class={codeClass}>document</code>. Sans ce filtre,
                        l'outil cherche dans les deux.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_nanoid</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        Identifiant d'une collection, tel que renvoyé par <code class={codeClass}>listCollections</code
                        >.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_slug</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        Slug d'une collection du propriétaire du jeton. Pour une collection d'un autre propriétaire,
                        utilisez le <code class={codeClass}>nanoid</code> ou l'URL.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_url</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        URL de la forme <code class={codeClass}>/collections/&lt;nanoid&gt;/&lt;slug&gt;/</code>.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">page</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">Numéro de page, 1 par défaut.</td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">limit</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">Documents par page, 10 par défaut, 20 au plus.</td>
                </tr>
                <tr>
                    <td class="pr-4 py-1 font-mono">maxCharacters</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        Taille maximale de la réponse, {data.defaultMaxOutputChars} caractères par défaut, et
                        {data.maxOutputChars} au plus. Au-delà, le serveur tronque le texte et le signale.
                    </td>
                </tr>
            </tbody>
        </table>

        <p class="mb-2 text-sm text-gray-600">
            Fournissez au plus une des trois références de collection. Le <code class={codeClass}>nanoid</code> et l'URL
            sont globaux ; le slug se résout pour le propriétaire du jeton. Quand une collection limite la recherche, la
            réponse porte le détail dans <code class={codeClass}>filters.collection</code>.
        </p>

        <h3>Réponse</h3>

        <p class="mb-2">
            Si le fournisseur d'embeddings est indisponible, l'outil se rabat sur BM25 et renvoie
            <code class={codeClass}>semantic_error: "unavailable"</code>. L'appel réussit quand même.
        </p>

        <h3>Exemple</h3>

        <p class="mb-2">Appel :</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.semanticSearchCall}</pre>

        <p class="mb-2">Réponse :</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.semanticSearchResponse}</pre>
    </section>

    <section>
        <h2 id="readdocument">readDocument</h2>

        <p class="mb-2">
            <code class={codeClass}>readDocument</code> lit un nœud du corpus en Markdown, à partir de son
            <code class={codeClass}>nanoid</code>. Il renvoie une page à la fois et un
            <code class={codeClass}>next_offset</code>. Il utilise le rôle lecteur et n'accepte pas de SQL.
        </p>

        <h3>Paramètres</h3>

        <table class="my-4 text-sm">
            <thead>
                <tr class="text-left border-b border-gray-300">
                    <th class="pr-4 py-1">Paramètre</th>
                    <th class="pr-4 py-1">Requis</th>
                    <th class="py-1">Description</th>
                </tr>
            </thead>
            <tbody>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">nanoid</td>
                    <td class="pr-4 py-1">oui</td>
                    <td class="py-1">
                        Identifiant du nœud, tel que renvoyé par <code class={codeClass}>semanticSearch</code>.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">purpose</td>
                    <td class="pr-4 py-1">oui</td>
                    <td class="py-1">
                        Raison de l'appel, 400 caractères au plus. Le serveur l'écrit dans le journal d'accès.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">offset</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        Décalage en caractères dans le Markdown, 0 par défaut. Utilisez le
                        <code class={codeClass}>next_offset</code> de la page précédente.
                    </td>
                </tr>
                <tr>
                    <td class="pr-4 py-1 font-mono">maxCharacters</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        Taille de la page, {data.defaultMaxOutputChars} caractères par défaut, {data.maxOutputChars}
                        au plus.
                    </td>
                </tr>
            </tbody>
        </table>

        <h3>Réponse</h3>

        <p class="mb-2">
            Le texte est du Markdown brut. Sa première ligne est un commentaire HTML avec les métadonnées de pagination.
            Quand <code class={codeClass}>next_offset</code> n'est pas <code class={codeClass}>null</code>, rappelez
            l'outil avec cette valeur.
        </p>

        <p class="mb-2">
            Un conteneur, c'est-à-dire un livre ou une partie, n'a pas de texte propre. L'outil renvoie alors un tableau
            de ses sections, avec leur <code class={codeClass}>nanoid</code>, leur titre, leur taille et leur nombre de
            tokens. Lisez une section avec un second appel à
            <code class={codeClass}>readDocument</code>.
        </p>

        <h3>Exemple</h3>

        <p class="mb-2">Appel :</p>

        <pre class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.readDocumentCall}</pre>

        <p class="mb-2">Réponse :</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.readDocumentResponse}</pre>
    </section>

    <section>
        <h2 id="listcollections">listCollections</h2>

        <p class="mb-2">
            <code class={codeClass}>listCollections</code> liste les collections du propriétaire du jeton. Chaque entrée
            porte son <code class={codeClass}>nanoid</code>, son slug, son titre, son nombre d'éléments et son URL.
            Utilisez une de ces références avec <code class={codeClass}>semanticSearch</code> ou
            <code class={codeClass}>readCollection</code>.
        </p>

        <h3>Paramètres</h3>

        <table class="my-4 text-sm">
            <thead>
                <tr class="text-left border-b border-gray-300">
                    <th class="pr-4 py-1">Paramètre</th>
                    <th class="pr-4 py-1">Requis</th>
                    <th class="py-1">Description</th>
                </tr>
            </thead>
            <tbody>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">limit</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">Collections par page, 50 par défaut, 200 au plus.</td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">offset</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">Décalage dans la liste, 0 par défaut.</td>
                </tr>
                <tr>
                    <td class="pr-4 py-1 font-mono">purpose</td>
                    <td class="pr-4 py-1">oui</td>
                    <td class="py-1">
                        Raison de l'appel, 400 caractères au plus. Le serveur l'écrit dans le journal d'accès.
                    </td>
                </tr>
            </tbody>
        </table>

        <h3>Réponse</h3>

        <p class="mb-2">
            La réponse contient <code class={codeClass}>collections</code>, puis les valeurs
            <code class={codeClass}>limit</code> et <code class={codeClass}>offset</code> de l'appel. Quand la liste est
            pleine, d'autres collections existent peut-être : augmentez <code class={codeClass}>offset</code>.
        </p>

        <h3>Exemple</h3>

        <p class="mb-2">Appel :</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.listCollectionsCall}</pre>

        <p class="mb-2">Réponse :</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.listCollectionsResponse}</pre>
    </section>

    <section>
        <h2 id="readcollection">readCollection</h2>

        <p class="mb-2">
            <code class={codeClass}>readCollection</code> lit une collection à partir d'une seule référence :
            <code class={codeClass}>collection_nanoid</code>, <code class={codeClass}>collection_slug</code> ou
            <code class={codeClass}>collection_url</code>. Il renvoie la collection, la liste de ses documents et son
            corps converti en texte, par pages.
        </p>

        <p class="mb-2">
            Un document retiré du corpus garde son slug et porte
            <code class={codeClass}>available: false</code>.
        </p>

        <h3>Paramètres</h3>

        <table class="my-4 text-sm">
            <thead>
                <tr class="text-left border-b border-gray-300">
                    <th class="pr-4 py-1">Paramètre</th>
                    <th class="pr-4 py-1">Requis</th>
                    <th class="py-1">Description</th>
                </tr>
            </thead>
            <tbody>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_nanoid</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        Identifiant de la collection, tel que renvoyé par
                        <code class={codeClass}>listCollections</code>.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_slug</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">Slug d'une collection du propriétaire du jeton.</td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">collection_url</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        URL de la forme <code class={codeClass}>/collections/&lt;nanoid&gt;/&lt;slug&gt;/</code>.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">offset</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        Décalage en caractères dans le corps, 0 par défaut. Utilisez le
                        <code class={codeClass}>next_offset</code> de la page précédente.
                    </td>
                </tr>
                <tr class="border-b border-gray-200">
                    <td class="pr-4 py-1 font-mono">maxCharacters</td>
                    <td class="pr-4 py-1">non</td>
                    <td class="py-1">
                        Taille de la page, {data.defaultMaxOutputChars} caractères par défaut, {data.maxOutputChars}
                        au plus.
                    </td>
                </tr>
                <tr>
                    <td class="pr-4 py-1 font-mono">purpose</td>
                    <td class="pr-4 py-1">oui</td>
                    <td class="py-1">
                        Raison de l'appel, 400 caractères au plus. Le serveur l'écrit dans le journal d'accès.
                    </td>
                </tr>
            </tbody>
        </table>

        <h3>Réponse</h3>

        <p class="mb-2">
            Le corps est du texte brut, tiré du HTML sémantique de la page. Quand
            <code class={codeClass}>next_offset</code> n'est pas <code class={codeClass}>null</code>, rappelez l'outil
            avec cette valeur pour lire la suite.
        </p>

        <h3>Exemple</h3>

        <p class="mb-2">Appel :</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.readCollectionCall}</pre>

        <p class="mb-2">Réponse :</p>

        <pre
            class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.readCollectionResponse}</pre>
    </section>

    <section>
        <h2 id="readonlysqlquery">readOnlySqlQuery</h2>

        <section>
            <h3>Accès SQL en lecture seule par conception</h3>

            <p class="mb-2">L'accès SQL est limité en lecture par ces deux mécanismes :</p>

            <ul class="list-disc pl-6 mb-2">
                <li>
                    Rôle PostgreSQL : les requêtes utilisent le rôle dédié
                    <code class={codeClass}>{data.readerRole}</code>, avec SELECT sur les tables du corpus et rien
                    d'autre.
                </li>
                <li>
                    Transaction : chaque requête s'exécute dans une transaction READ ONLY avec un délai d'expiration de
                    10 secondes.
                </li>
            </ul>
        </section>

        <section>
            <h3>Recherche vectorielle avec readOnlySqlQuery</h3>

            <p class="mb-2">
                Il est possible de générer des embeddings directement en SQL à l'aide de la fonction
                <code class={codeClass}>vectorize('some text')</code>, ce qui permet d'effectuer des recherches
                sémantiques.
            </p>

            <p class="mb-2">
                L'argument de <code class={codeClass}>vectorize</code> doit être un seul littéral de type chaîne. Les
                colonnes et les expressions sont refusées. Une requête peut utiliser au plus {data.maxTexts} textes distincts,
                avec au plus {data.maxChars} caractères chacun.
            </p>

            <p class="mb-2">
                Le serveur génère les embeddings avec le modèle de requête
                <code class={codeClass}>voyage-4-lite</code> de
                <a
                    href="https://docs.voyageai.com/docs/embeddings"
                    class="text-blue-600 hover:underline">Voyage AI</a
                >.
            </p>

            <p class="mb-2">Exemple :</p>

            <pre class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.sqlExample}</pre>
        </section>

        <h3>Tables disponibles</h3>

        {#if data.schema}
            <pre class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{data.schema}</pre>
        {:else}
            <p class="mb-4 text-sm text-gray-500 italic">
                Le schéma est indisponible car le rôle lecteur MCP n'est pas configuré.
            </p>
        {/if}
    </section>

    <section>
        <h2 id="utilisation">Utilisation</h2>

        <p class="mb-2">Lister les outils :</p>

        <pre class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-2">{snippets.curlList}</pre>

        <p class="mb-4 text-sm text-gray-500">
            Utilisez le slash final : l'identifiant de ressource OAuth est /mcp/readonly/. L'endpoint répond aussi sans
            le slash.
        </p>
    </section>

    <section>
        <h2 id="configuration">Configuration dans un Harness</h2>

        <h3>OpenCode</h3>

        <p class="mb-2">Ajoutez ceci à votre opencode.jsonc :</p>

        <pre class="bg-gray-100 p-4 rounded-md overflow-x-auto text-xs font-mono mb-4">{snippets.opencodeConfig}</pre>

        <h3>Claude Desktop</h3>

        <p class="mb-2">
            Dans Claude Desktop, ouvrez Settings → Connectors → Add custom connector et saisissez l'URL
            <code class={codeClass}>{snippets.endpoint}</code>. Ajoutez ensuite un en-tête statique
            <code class={codeClass}>Authorization</code> avec la valeur
            <code class={codeClass}>Bearer &lt;votre jeton&gt;</code>.
        </p>
    </section>
</main>
