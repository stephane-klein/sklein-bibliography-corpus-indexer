<script>
    let { data } = $props();

    const title = "OPDS catalog";
    const codeClass = "bg-gray-100 px-1 py-0.5 rounded-sm";
    const feedUrl = `${data.origin}/opds`;
</script>

<svelte:head>
    <title>{title}</title>
</svelte:head>

<main class="doc">
    <h1>{title}</h1>

    <p class="mb-2">
        The application serves a dynamic
        <a
            href="https://specs.opds.io/opds-1.2"
            class="text-blue-600 hover:underline"
        >
            OPDS 1.2
        </a>
        catalog.
        <a
            href="https://koreader.rocks/"
            class="text-blue-600 hover:underline"
        >
            KOReader
        </a>
        uses it to browse the books and download their EPUB or PDF file.
    </p>

    {#if !data.storageConfigured}
        <p class="my-3 border border-yellow-300 bg-yellow-50 px-3 py-2">
            Object storage is not configured. The catalog still lists the books, but downloads return 503.
        </p>
    {/if}

    <nav
        aria-label="On this page"
        class="doc-toc"
    >
        <p>On this page</p>
        <ul>
            <li><a href="#setup">Set up in KOReader</a></li>
            <li><a href="#limits">Limitations</a></li>
        </ul>
    </nav>

    <section>
        <h2 id="setup">Set up in KOReader</h2>

        <ol>
            <li>Open the file browser, then the top menu, then <strong>OPDS catalog</strong>.</li>
            <li>Add a catalog.</li>
            <li>Set the URL to <code class={codeClass}>{feedUrl}</code>.</li>
            <li>Set the user name to your account email.</li>
            <li>Set the password to your account password or an API token.</li>
            <li>
                Open <strong>Books</strong>, choose a book, then choose <strong>EPUB</strong> or
                <strong>PDF</strong>.
            </li>
        </ol>

        <p>
            A browser shows this page at the same URL. KOReader receives the Atom feed because it sends a different
            <code class={codeClass}>Accept</code> header.
        </p>
    </section>

    <section>
        <h2 id="limits">Limitations</h2>

        <ul>
            <li>Only books with an EPUB or PDF source file are listed. Standalone Markdown documents are not.</li>
            <li>Covers, OPDS search and reading progress synchronization are not implemented.</li>
            <li>The catalog uses OPDS 1.2 Atom. OPDS 2.0 is not used.</li>
        </ul>
    </section>
</main>
