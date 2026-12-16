<script>
    let { data } = $props();

    const title = "Catalogue OPDS";
    const codeClass = "bg-gray-100 px-1 py-0.5 rounded-sm";
    const feedUrl = `${data.origin}/opds`;
</script>

<svelte:head>
    <title>{title}</title>
</svelte:head>

<main class="doc">
    <h1>{title}</h1>

    <p class="mb-2">
        L'application expose un catalogue
        <a
            href="https://specs.opds.io/opds-1.2"
            class="text-blue-600 hover:underline"
        >
            OPDS 1.2
        </a>
        dynamique.
        <a
            href="https://koreader.rocks/"
            class="text-blue-600 hover:underline"
        >
            KOReader
        </a>
        l'utilise pour parcourir les livres et télécharger leur fichier EPUB ou PDF.
    </p>

    {#if !data.storageConfigured}
        <p class="my-3 border border-yellow-300 bg-yellow-50 px-3 py-2">
            Le stockage objet n'est pas configuré. Le catalogue liste quand même les livres, mais les téléchargements
            renvoient 503.
        </p>
    {/if}

    <nav
        aria-label="Sur cette page"
        class="doc-toc"
    >
        <p>Sur cette page</p>
        <ul>
            <li><a href="#configuration">Configuration dans KOReader</a></li>
            <li><a href="#limites">Limites</a></li>
        </ul>
    </nav>

    <section>
        <h2 id="configuration">Configuration dans KOReader</h2>

        <ol>
            <li>Ouvrez le navigateur de fichiers, puis le menu du haut, puis <strong>OPDS catalog</strong>.</li>
            <li>Ajoutez un catalogue.</li>
            <li>Mettez l'URL <code class={codeClass}>{feedUrl}</code>.</li>
            <li>Mettez l'email de votre compte comme nom d'utilisateur.</li>
            <li>Mettez votre mot de passe ou un token API comme mot de passe.</li>
            <li>
                Ouvrez <strong>Books</strong>, choisissez un livre, puis choisissez <strong>EPUB</strong> ou
                <strong>PDF</strong>.
            </li>
        </ol>

        <p>
            Un navigateur affiche cette page à la même URL. KOReader reçoit le flux Atom parce qu'il envoie un en-tête
            <code class={codeClass}>Accept</code> différent.
        </p>
    </section>

    <section>
        <h2 id="limites">Limites</h2>

        <ul>
            <li>
                Seuls les livres avec un fichier source EPUB ou PDF sont listés. Les articles Markdown seuls ne le sont
                pas.
            </li>
            <li>Les couvertures, la recherche OPDS et la synchronisation de progression ne sont pas implémentées.</li>
            <li>Le catalogue utilise OPDS 1.2 Atom. OPDS 2.0 n'est pas utilisé.</li>
        </ul>
    </section>
</main>
