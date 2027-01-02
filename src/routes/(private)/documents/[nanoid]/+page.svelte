<script>
    import { enhance } from "$app/forms";
    import { mount, onMount, unmount } from "svelte";
    import { afterNavigate, goto } from "$app/navigation";
    import { navigating } from "$app/state";
    import HelpTip from "#lib/client/HelpTip.svelte";
    import { m } from "#lib/paraglide/messages.js";
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { chunkIndexFromHash, chunkRangeContains } from "#lib/shared/document-anchor.js";
    import { formatFileSize } from "#lib/shared/format-file-size.js";
    import { startReadingTimer } from "./_components/reading-timer.js";

    let { data, form } = $props();

    const navigation = $derived(data.navigation);
    let articleElement = $state(null);
    let verifiedCheckbox = $state(null);
    let activeAnchor = null;
    let highlightTimer = null;
    const copiedTimers = new WeakMap();

    // The text of the document is ready-made HTML, so the help tips are added after it.
    $effect(() => {
        if (!articleElement || !data.contentHtml) return;

        const tips = Array.from(articleElement.querySelectorAll("[data-deduced-title]"), (target, index) =>
            mount(HelpTip, {
                target,
                props: {
                    id: `deduced-title-${index}`,
                    label: m.document_deduced_title_help_label(),
                    text: m.document_deduced_title_help(),
                },
            }),
        );

        return () => {
            for (const tip of tips) unmount(tip);
        };
    });

    function prefersReducedMotion() {
        return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    }

    function findChunkBlock(index) {
        if (!articleElement) {
            return null;
        }

        const direct = document.getElementById(`chunk-${index}`);

        if (direct && articleElement.contains(direct)) {
            return direct;
        }

        for (const element of articleElement.querySelectorAll("[data-chunk-start][data-chunk-end]")) {
            const start = Number(element.dataset.chunkStart);
            const end = Number(element.dataset.chunkEnd);

            if (chunkRangeContains(start, end, index)) {
                return element;
            }
        }

        return null;
    }

    function targetFromHash() {
        const raw = window.location.hash.replace(/^#/u, "");

        if (!raw) {
            return null;
        }

        let id;

        try {
            id = decodeURIComponent(raw);
        } catch {
            return null;
        }

        const direct = document.getElementById(id);

        if (direct && articleElement?.contains(direct)) {
            return direct;
        }

        const chunkIndex = chunkIndexFromHash(id);

        return chunkIndex === null ? null : findChunkBlock(chunkIndex);
    }

    function flashAnchor(element) {
        element.classList.remove("anchor-flash");
        // Restart the animation when the same anchor is opened twice.
        void element.offsetWidth;
        element.classList.add("anchor-flash");
        element.scrollIntoView({
            behavior: prefersReducedMotion() ? "auto" : "smooth",
            block: "start",
        });

        clearTimeout(highlightTimer);
        highlightTimer = setTimeout(() => element.classList.remove("anchor-flash"), 2600);
    }

    function applyHash() {
        const target = targetFromHash();

        if (activeAnchor && activeAnchor !== target) {
            activeAnchor.classList.remove("anchor-active");
            activeAnchor = null;
        }

        if (!target) {
            return;
        }

        activeAnchor = target;
        target.classList.add("anchor-active");
        flashAnchor(target);
    }

    async function copyAnchorLink(link) {
        const href = link.getAttribute("href");
        const url = new URL(href, window.location.href).href;
        const glyph = link.querySelector("span");
        const previousTitle = link.getAttribute("title");
        const previousAriaLabel = link.getAttribute("aria-label");

        try {
            await navigator.clipboard.writeText(url);
        } catch {
            // The address bar already holds the anchor when the clipboard is
            // unavailable; leave the label alone.
            return;
        }

        if (!glyph) {
            return;
        }

        clearTimeout(copiedTimers.get(link));
        glyph.textContent = "✓";
        link.setAttribute("title", m.documents_anchor_copied());
        link.setAttribute("aria-label", m.documents_anchor_copied());

        copiedTimers.set(
            link,
            setTimeout(() => {
                glyph.textContent = "#";

                if (previousTitle === null) {
                    link.removeAttribute("title");
                } else {
                    link.setAttribute("title", previousTitle);
                }

                if (previousAriaLabel === null) {
                    link.removeAttribute("aria-label");
                } else {
                    link.setAttribute("aria-label", previousAriaLabel);
                }
            }, 1800),
        );
    }

    function handleAnchorClick(event) {
        if (!(event.target instanceof Element)) {
            return;
        }

        const link = event.target.closest("a.anchor-link");

        if (!link || !articleElement?.contains(link)) {
            return;
        }

        // The browser updates the hash and fires hashchange; the listener
        // scrolls to the block and highlights it. The link is copied too.
        void copyAnchorLink(link);
    }

    // The click listener lives on the rendered article, not as a Svelte event
    // attribute: the article is not an interactive element, and its links are
    // already keyboard accessible.
    $effect(() => {
        const element = articleElement;

        if (!element) {
            return;
        }

        element.addEventListener("click", handleAnchorClick);

        return () => element.removeEventListener("click", handleAnchorClick);
    });

    // afterNavigate can run before bind:this has set articleElement. Applying
    // the hash here as well covers the first render when it arrives later.
    $effect(() => {
        if (articleElement) {
            applyHash();
        }
    });

    afterNavigate(() => {
        applyHash();
    });

    // The load functions of the previous, parent and next pages run on hover
    // from SvelteKit's prefetch, so the access counter is sent here when the
    // page is actually shown.
    $effect(() => {
        const nanoid = data.contentNode.nanoid;

        void fetch(`/documents/${nanoid}/access/`, { method: "POST", keepalive: true }).catch(() => {});
    });

    $effect(() => {
        if (data.contentNode.is_container) {
            return;
        }

        return startReadingTimer(`/documents/${data.contentNode.nanoid}/reading/`);
    });

    onMount(() => {
        // afterNavigate normally covers the first render. Running here as well
        // makes the anchor work when the article is bound after that callback.
        applyHash();
        window.addEventListener("hashchange", applyHash);

        return () => {
            window.removeEventListener("hashchange", applyHash);
            clearTimeout(highlightTimer);
        };
    });

    function formatNumber(value) {
        return new Intl.NumberFormat(getLocale()).format(value);
    }

    function formatVideoDuration(value) {
        if (!Number.isInteger(value) || value <= 0) {
            return null;
        }

        const hours = Math.floor(value / 3600);
        const minutes = Math.floor((value % 3600) / 60);
        const seconds = value % 60;

        return [
            hours > 0 ? `${hours} h` : null,
            minutes > 0 ? `${minutes} min` : null,
            seconds > 0 ? `${seconds} s` : null,
        ]
            .filter((part) => part !== null)
            .join(" ");
    }

    function documentTitle() {
        const book = navigation ? ` — ${navigation.book.title}` : "";

        return `${data.contentNode.title}${book} — ${m.app_name()}`;
    }

    // The band stands in for the metadata list on a nested page, so it shows
    // the same bibliographic facts without the empty placeholders.
    function bookMetaParts() {
        return [
            data.contentNode.authors.join(", "),
            data.contentNode.original_published_date,
            formatVideoDuration(data.contentNode.video_duration_seconds),
            data.contentNode.source_url === null ? (data.contentNode.source_kind?.toUpperCase() ?? null) : null,
        ].filter((part) => part);
    }

    function readyHint() {
        return m.documents_outline_ready_hint({ model: data.embeddingModel });
    }

    function staleHint() {
        return m.documents_outline_stale_hint({ model: data.embeddingModel });
    }

    const DERIVATIVE_KIND_LABELS = {
        summary: () => m.documents_derivative_kind_summary(),
        synthesis: () => m.documents_derivative_kind_synthesis(),
        analysis: () => m.documents_derivative_kind_analysis(),
        comparison: () => m.documents_derivative_kind_comparison(),
        translation: () => m.documents_derivative_kind_translation(),
        extraction: () => m.documents_derivative_kind_extraction(),
        compilation: () => m.documents_derivative_kind_compilation(),
        collation: () => m.documents_derivative_kind_collation(),
    };

    function derivativeKindLabel(kind) {
        return DERIVATIVE_KIND_LABELS[kind]?.() ?? kind;
    }

    function formatVariant(variant) {
        if (!variant) {
            return "";
        }

        const text = variant.replaceAll("_", " ");

        return text.charAt(0).toUpperCase() + text.slice(1);
    }

    function derivativeLabel() {
        return [
            derivativeKindLabel(data.contentNode.derivative_kind),
            formatVariant(data.contentNode.derivative_variant),
        ]
            .filter(Boolean)
            .join(" · ");
    }

    function sourceRoleLabel(role) {
        if (role === "primary") {
            return m.documents_source_role_primary();
        }

        if (role === "secondary") {
            return m.documents_source_role_secondary();
        }

        if (role === "compared") {
            return m.documents_source_role_compared();
        }

        return role;
    }

    function verificationErrorMessage(key) {
        return key === "not_found" ? m.documents_verify_error_not_found() : m.documents_verify_error_forbidden();
    }

    // Arrow keys follow the book links from anywhere except a field.
    // Alt+ArrowUp walks up to the parent chapter; Alt+Left and Alt+Right stay
    // with the browser history.
    function handleBookNavigationKeydown(event) {
        if (
            event.defaultPrevented ||
            event.repeat ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            navigating.to ||
            !navigation
        ) {
            return;
        }

        const target = event.target;

        if (
            target instanceof HTMLElement &&
            (target.tagName === "INPUT" ||
                target.tagName === "TEXTAREA" ||
                target.tagName === "SELECT" ||
                target.isContentEditable)
        ) {
            return;
        }

        if (event.key === "ArrowLeft" && !event.altKey && navigation.previous) {
            event.preventDefault();
            void goto(`/documents/${navigation.previous.nanoid}/`).catch(() => {});
        } else if (event.key === "ArrowRight" && !event.altKey && navigation.next) {
            event.preventDefault();
            void goto(`/documents/${navigation.next.nanoid}/`).catch(() => {});
        } else if (event.key === "ArrowUp" && event.altKey && navigation.parent) {
            event.preventDefault();
            void goto(`/documents/${navigation.parent.nanoid}/`).catch(() => {});
        }
    }
</script>

<svelte:head>
    <title>{documentTitle()}</title>
</svelte:head>

<svelte:window onkeydown={handleBookNavigationKeydown} />

{#snippet stateCell(node)}
    {#if node.state === "ready"}
        <span
            class="font-semibold text-green-600"
            title={readyHint()}
        >
            ✓
        </span>
    {:else if node.state === "none"}
        <span
            class="inline-block rounded-sm border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700"
            title={m.documents_outline_none_hint()}
        >
            {m.documents_outline_none()}
        </span>
    {:else if node.state === "stale"}
        <span
            class="inline-block rounded-sm border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700"
            title={staleHint()}
        >
            {m.documents_outline_stale()}
        </span>
    {:else if node.state === "partial"}
        <span
            class="inline-block rounded-sm border border-gray-200 bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold text-gray-600"
            title={m.documents_outline_partial_hint({ model: data.embeddingModel })}
        >
            {m.documents_outline_partial()}
        </span>
    {:else if node.state === "pending"}
        <span
            class="inline-block rounded-sm border border-gray-200 bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold text-gray-600"
        >
            {m.documents_outline_pending()}
        </span>
    {/if}
{/snippet}

{#snippet outlineRows(nodes, depth)}
    {#each nodes as node (node.id)}
        <tr class="border-b border-gray-200 hover:bg-gray-100">
            <th
                scope="row"
                class="py-1.5 pr-2 text-left align-top font-normal"
                style={`padding-left: ${1.25 + depth * 1.25}rem`}
            >
                <a
                    href="/documents/{node.nanoid}/"
                    class="text-blue-600 no-underline hover:underline"
                >
                    {node.title}
                </a>
            </th>
            <td class="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap align-top text-gray-700">
                {formatNumber(node.tokens)}
            </td>
            <td class="py-1.5 pr-2 text-center align-top whitespace-nowrap">{@render stateCell(node)}</td>
        </tr>
        {@render outlineRows(node.children, depth + 1)}
    {/each}
{/snippet}

{#snippet bookBand()}
    <div class="mt-4 rounded-sm border border-gray-200 bg-gray-50 px-4 py-3">
        <p class="text-[11px] font-bold uppercase tracking-wider text-gray-500">
            {m.documents_book_label()}
        </p>
        <p class="mt-1">
            <a
                href="/documents/{navigation.book.nanoid}/"
                class="book-band-title font-semibold text-gray-900 no-underline hover:underline"
                title={navigation.book.title}
            >
                {navigation.book.title}
            </a>
        </p>
        {#if bookMetaParts().length > 0}
            <p class="mt-1 text-sm text-gray-500">{bookMetaParts().join(" · ")}</p>
        {/if}
        {#if data.contentNode.source_url}
            <p class="mt-1 text-sm">
                <a
                    href={data.contentNode.source_url}
                    class="text-blue-600 break-all no-underline hover:underline"
                >
                    {data.contentNode.source_url}
                </a>
            </p>
        {/if}
        {#if navigation.ancestors.length > 0}
            <nav
                class="mt-1 text-sm"
                aria-label={m.documents_breadcrumb_label()}
            >
                <ol class="flex flex-wrap items-center gap-x-2 text-gray-500">
                    {#each navigation.ancestors as ancestor, index (ancestor.id)}
                        <li class="flex items-center gap-x-2">
                            {#if index > 0}
                                <span
                                    class="text-gray-400"
                                    aria-hidden="true"
                                >
                                    ›
                                </span>
                            {/if}
                            <a
                                href="/documents/{ancestor.nanoid}/"
                                class="text-gray-600 no-underline hover:text-blue-600 hover:underline"
                            >
                                {ancestor.title}
                            </a>
                        </li>
                    {/each}
                </ol>
            </nav>
        {/if}
    </div>
{/snippet}

{#snippet bookPager(extraClass)}
    <nav
        class="book-pager reading-measure {extraClass}"
        aria-label={m.documents_nav_label()}
        data-sveltekit-preload-data="hover"
    >
        {#if navigation.previous}
            <a
                href="/documents/{navigation.previous.nanoid}/"
                rel="prev"
                class="book-pager-start"
                aria-label={m.documents_nav_previous_aria({ title: navigation.previous.title })}
                aria-keyshortcuts="ArrowLeft"
                title={m.documents_nav_previous_title({ title: navigation.previous.title })}
            >
                <kbd
                    class="book-pager-key"
                    aria-hidden="true"
                >
                    ←
                </kbd>
                <span>← {m.documents_nav_previous()}</span>
            </a>
        {/if}

        {#if navigation.parent}
            <a
                href="/documents/{navigation.parent.nanoid}/"
                class="book-pager-center"
                aria-label={m.documents_nav_parent_aria({ title: navigation.parent.title })}
                aria-keyshortcuts="Alt+ArrowUp"
                title={m.documents_nav_parent_title({ title: navigation.parent.title })}
            >
                <kbd
                    class="book-pager-key"
                    aria-hidden="true"
                >
                    Alt+↑
                </kbd>
                <span>↑ {m.documents_nav_parent()}</span>
            </a>
        {/if}

        {#if navigation.next}
            <a
                href="/documents/{navigation.next.nanoid}/"
                rel="next"
                class="book-pager-end"
                aria-label={m.documents_nav_next_aria({ title: navigation.next.title })}
                aria-keyshortcuts="ArrowRight"
                title={m.documents_nav_next_title({ title: navigation.next.title })}
            >
                <kbd
                    class="book-pager-key"
                    aria-hidden="true"
                >
                    →
                </kbd>
                <span>{m.documents_nav_next()} →</span>
            </a>
        {/if}
    </nav>
{/snippet}

<main class="page px-5 pt-7 pb-16">
    <a
        href="/documents"
        class="text-sm text-blue-600 no-underline hover:underline"
    >
        {m.documents_back()}
    </a>

    {#if navigation}
        {@render bookBand()}
    {/if}

    {#if navigation}
        {@render bookPager("mt-5")}
    {/if}

    <div class="reading-measure mt-4 mb-5 flex items-baseline justify-between gap-4">
        <h1 class="text-xl font-bold">{data.contentNode.title}</h1>
        {#if !data.contentNode.is_container}
            <a
                href="/documents/{data.contentNode.nanoid}/markdown/"
                class="shrink-0 text-sm text-blue-600 no-underline hover:underline"
                title={m.documents_detail_markdown_hint()}
            >
                {m.documents_detail_markdown()}
            </a>
        {/if}
    </div>

    <div class="reading-measure mb-5">
        {#if data.contentNode.canVerify}
            <form
                method="POST"
                action="?/setVerification"
                {@attach enhance(() => async ({ result, update }) => {
                    await update({ reset: false });

                    if (result.type !== "success" && verifiedCheckbox) {
                        verifiedCheckbox.checked = data.contentNode.verified;
                    }
                })}
            >
                <label
                    class="inline-flex cursor-pointer items-center gap-2 text-sm text-gray-700"
                    title={data.contentNode.verified ? m.documents_unverify_action() : m.documents_verify_action()}
                >
                    <input
                        bind:this={verifiedCheckbox}
                        type="checkbox"
                        name="verified"
                        value="1"
                        checked={data.contentNode.verified}
                        onchange={(event) => event.currentTarget.form.requestSubmit()}
                        class="h-4 w-4 rounded border-gray-300 text-blue-600 focus:outline-2 focus:outline-blue-600"
                    />
                    {m.documents_verified_badge()}
                </label>
            </form>
        {:else}
            <label
                class="inline-flex items-center gap-2 text-sm text-gray-600"
                title={m.documents_verify_error_forbidden()}
            >
                <input
                    type="checkbox"
                    checked={data.contentNode.verified}
                    disabled
                    class="h-4 w-4 rounded border-gray-300 text-blue-600"
                />
                {m.documents_verified_badge()}
            </label>
        {/if}
    </div>

    {#if form?.verified}
        <p
            class="reading-measure mb-5 text-sm text-green-700"
            role="status"
        >
            {m.documents_verify_done()}
        </p>
    {:else if form?.unverified}
        <p
            class="reading-measure mb-5 text-sm text-green-700"
            role="status"
        >
            {m.documents_unverify_done()}
        </p>
    {:else if form?.errorKey}
        <p
            class="reading-measure mb-5 text-sm text-red-600"
            role="alert"
        >
            {verificationErrorMessage(form.errorKey)}
        </p>
    {/if}

    {#if data.contentNode.derivative_kind}
        <p class="reading-measure mb-5">
            <span
                class="inline-block rounded-sm border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-700"
            >
                {m.documents_detail_derivative_label()} · {derivativeLabel()}
            </span>
        </p>
    {/if}

    {#if !navigation}
        <dl class="reading-measure grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm mb-8">
            <dt class="text-gray-500">{m.documents_column_authors()}</dt>
            <dd>{data.contentNode.authors.length > 0 ? data.contentNode.authors.join(", ") : "—"}</dd>

            <dt class="text-gray-500">{m.documents_column_original_date()}</dt>
            <dd>{data.contentNode.original_published_date ?? "—"}</dd>

            {#if data.contentNode.video_duration_seconds}
                <dt class="text-gray-500">{m.documents_column_video_duration()}</dt>
                <dd>{formatVideoDuration(data.contentNode.video_duration_seconds)}</dd>
            {/if}

            <dt class="text-gray-500">{m.documents_detail_source_label()}</dt>
            <dd>
                {#if data.contentNode.source_url}
                    <a
                        href={data.contentNode.source_url}
                        class="text-blue-600 break-all no-underline hover:underline"
                    >
                        {data.contentNode.source_url}
                    </a>
                {:else if data.contentNode.source_kind === "epub"}
                    <span
                        class="inline-block rounded-sm border border-gray-200 bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-600"
                    >
                        {m.documents_source_epub()}
                    </span>
                {:else if data.contentNode.source_kind === "pdf"}
                    <span
                        class="inline-block rounded-sm border border-gray-200 bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-600"
                    >
                        {m.documents_source_pdf()}
                    </span>
                {:else}
                    —
                {/if}
            </dd>
        </dl>
    {/if}

    {#if data.contentNode.speaker_attribution === "text"}
        <aside
            class="reading-measure mb-8 rounded-sm border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
            aria-labelledby="speaker-warning-title"
        >
            <p
                id="speaker-warning-title"
                class="font-semibold"
            >
                {m.documents_speakers_warning_title()}
            </p>
            <p class="mt-1">{m.documents_speakers_warning_text()}</p>
        </aside>
    {/if}

    {#if data.contentNode.source_files.length > 0}
        <section class="reading-measure mb-8">
            <h2 class="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">
                {m.documents_source_files_label()}
            </h2>
            <ul class="list-none m-0 p-0">
                {#each data.contentNode.source_files as file (file.id)}
                    <li class="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-sm">
                        <span class="text-gray-900">{file.file_name}</span>
                        <span
                            class="text-gray-400"
                            aria-hidden="true"
                        >
                            |
                        </span>
                        {#if file.content_type === "application/pdf"}
                            <a
                                href="/documents/{data.contentNode.nanoid}/source-files/{file.id}/view/"
                                class="text-blue-600 no-underline hover:underline"
                            >
                                {m.documents_source_files_view()}
                            </a>
                            <span
                                class="text-gray-400"
                                aria-hidden="true"
                            >
                                |
                            </span>
                        {/if}
                        <a
                            href="/documents/{data.contentNode.nanoid}/source-files/{file.id}/"
                            class="text-blue-600 no-underline hover:underline"
                            download={file.file_name}
                        >
                            {m.documents_source_files_download()}
                        </a>
                        <span class="text-gray-500">{file.content_type === "application/pdf" ? "PDF" : "EPUB"}</span>
                        <span class="text-gray-500">{formatFileSize(file.byte_size)}</span>
                    </li>
                {/each}
            </ul>
        </section>
    {/if}

    {#if data.contentNode.sources.length > 0}
        <section class="reading-measure mb-8">
            <h2 class="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">
                {m.documents_detail_sources_label()}
            </h2>
            <ul class="list-none m-0 p-0">
                {#each data.contentNode.sources as source (source.nanoid)}
                    <li class="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-sm">
                        <a
                            href="/documents/{source.nanoid}/"
                            class="text-blue-600 no-underline hover:underline"
                        >
                            {source.title}
                        </a>
                        <span
                            class="inline-block rounded-sm border border-gray-200 bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-600"
                        >
                            {sourceRoleLabel(source.role)}
                        </span>
                    </li>
                {/each}
            </ul>
        </section>
    {/if}

    {#if data.outline}
        <div>
            <h2 class="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">
                {m.documents_outline_title()}
                <span class="ml-2 font-normal normal-case tracking-normal text-gray-500">
                    {m.documents_outline_summary({
                        sections: formatNumber(data.outline.sectionCount),
                        tokens: formatNumber(data.outline.totalTokens),
                    })}
                </span>
            </h2>

            {#if data.outline.children.length === 0}
                <p class="text-sm text-gray-500 italic">{m.documents_outline_empty()}</p>
            {:else}
                <div
                    class="overflow-x-auto"
                    data-sveltekit-preload-data="hover"
                >
                    <table class="w-full text-sm border-collapse">
                        <colgroup>
                            <col />
                            <col class="w-28" />
                            <col class="w-24" />
                        </colgroup>
                        <thead>
                            <tr>
                                <th
                                    scope="col"
                                    class="text-left text-xs font-bold uppercase tracking-wider text-gray-500 pb-1.5 pr-2 border-b-2 border-gray-300"
                                >
                                    {m.documents_column_title()}
                                </th>
                                <th
                                    scope="col"
                                    class="text-right text-xs font-bold uppercase tracking-wider text-gray-500 pb-1.5 pr-2 border-b-2 border-gray-300"
                                >
                                    {m.documents_outline_tokens()}
                                </th>
                                <th
                                    scope="col"
                                    class="text-center text-xs font-bold uppercase tracking-wider text-gray-500 pb-1.5 pr-2 border-b-2 border-gray-300"
                                >
                                    {m.documents_outline_vectorized()}
                                </th>
                            </tr>
                        </thead>
                        {#each data.outline.children as group (group.id)}
                            <tbody>
                                <tr class="bg-blue-50 border-b border-gray-200">
                                    <th
                                        scope={group.children.length > 0 ? "rowgroup" : "row"}
                                        class="py-2 pr-2 text-left align-top font-semibold text-gray-900"
                                    >
                                        {#if group.isFile}
                                            <a
                                                href="/documents/{group.nanoid}/"
                                                class="no-underline text-inherit hover:underline"
                                            >
                                                {group.title}
                                            </a>
                                        {:else}
                                            {group.title}
                                        {/if}
                                    </th>
                                    <td
                                        class="py-2 pr-2 text-right tabular-nums whitespace-nowrap align-top font-semibold text-gray-700"
                                    >
                                        {formatNumber(group.totalTokens)}
                                    </td>
                                    <td class="py-2 pr-2 text-center align-top whitespace-nowrap">
                                        {@render stateCell(group)}
                                    </td>
                                </tr>
                                {@render outlineRows(group.children, 1)}
                            </tbody>
                        {/each}
                    </table>
                </div>
            {/if}
        </div>
    {:else}
        <h2 class="reading-measure text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">
            {m.documents_detail_content()}
        </h2>
        <article
            class="markdown-body markdown-prose reading-measure"
            bind:this={articleElement}
        >
            <!-- The HTML comes from renderMarkdown, where raw HTML is escaped. -->
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            {@html data.contentHtml}
        </article>
    {/if}

    {#if navigation}
        {@render bookPager("mt-10")}
    {/if}
</main>

<style>
    /* The page follows the `page` shell width; the text blocks keep a reading measure. */
    .reading-measure {
        max-width: 46rem;
        margin-inline: auto;
    }

    .markdown-body {
        font-size: 1.0625rem;
        line-height: 1.7;
        color: #1f2937;
        overflow-wrap: break-word;
    }

    .markdown-body :global(p) {
        margin: 0 0 1.15em;
    }

    .markdown-body :global(h2) {
        font-size: 1.3rem;
        font-weight: 700;
        line-height: 1.3;
        margin: 2.2em 0 0.7em;
    }

    .markdown-body :global(h3) {
        font-size: 1.1rem;
        font-weight: 700;
        margin: 1.8em 0 0.6em;
    }

    .markdown-body :global(h4),
    .markdown-body :global(h5),
    .markdown-body :global(h6) {
        font-size: 1rem;
        font-weight: 600;
        margin: 1.6em 0 0.5em;
    }

    .markdown-body :global(a) {
        color: #2563eb;
        text-decoration: none;
    }

    .markdown-body :global(a:hover) {
        text-decoration: underline;
    }

    /* The copy link stays discreet until the block is hovered or focused. */
    .markdown-body :global(.anchor-link) {
        margin-left: 0.3em;
        color: #9ca3af;
        font-size: 0.85em;
        text-decoration: none;
        opacity: 0;
        user-select: none;
        transition:
            opacity 120ms ease,
            color 120ms ease;
    }

    .markdown-body :global(p:hover > .anchor-link),
    .markdown-body :global(h1:hover > .anchor-link),
    .markdown-body :global(h2:hover > .anchor-link),
    .markdown-body :global(h3:hover > .anchor-link),
    .markdown-body :global(h4:hover > .anchor-link),
    .markdown-body :global(h5:hover > .anchor-link),
    .markdown-body :global(h6:hover > .anchor-link),
    .markdown-body :global(.anchor-link:focus-visible) {
        opacity: 1;
    }

    .markdown-body :global(.anchor-link:hover) {
        color: #2563eb;
    }

    /* The timecode opens the source video at the paragraph start. It stays
       discreet, like a transcript timestamp. */
    .markdown-body :global(a.timecode),
    .markdown-body :global(span.timecode) {
        display: inline-block;
        margin-right: 0.4em;
        padding: 0.05em 0.4em;
        border: 1px solid #e5e7eb;
        border-radius: 0.25rem;
        background: #f9fafb;
        color: #4b5563;
        font-size: 0.8em;
        font-variant-numeric: tabular-nums;
        text-decoration: none;
    }

    .markdown-body :global(a.timecode:hover) {
        border-color: #93c5fd;
        background: #eff6ff;
        color: #1d4ed8;
        text-decoration: none;
    }

    /* Touch screens have no hover: keep the link faintly visible. */
    @media (hover: none) {
        .markdown-body :global(.anchor-link) {
            opacity: 0.45;
        }
    }

    .markdown-body :global([id]) {
        scroll-margin-top: 1rem;
    }

    /* The block stays highlighted while its anchor is the active one. */
    .markdown-body :global(.anchor-active) {
        background-color: #fef9c3;
        border-radius: 0.2rem;
        box-shadow: 0 0 0 0.35rem #fef9c3;
    }

    .markdown-body :global(.anchor-active > .anchor-link) {
        color: #2563eb;
        opacity: 1;
    }

    .markdown-body :global(.anchor-flash) {
        border-radius: 0.2rem;
        animation: -global-anchor-flash 2.4s ease-out;
    }

    @keyframes -global-anchor-flash {
        0% {
            background-color: #fde68a;
            box-shadow: 0 0 0 0.35rem #fde68a;
        }

        100% {
            background-color: #fef9c3;
            box-shadow: 0 0 0 0.35rem #fef9c3;
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .markdown-body :global(.anchor-flash) {
            animation: none;
            background-color: #fde68a;
        }
    }

    /* Page number of the original edition: kept visible, no longer a link. */
    .markdown-body :global(a.page-ref),
    .markdown-body :global(a.page-ref:hover) {
        color: inherit;
        text-decoration: none;
        font-variant-numeric: tabular-nums;
    }

    .markdown-body :global(ul),
    .markdown-body :global(ol) {
        margin: 0 0 1.15em;
        padding-left: 1.5em;
    }

    /* The UnoCSS preflight turns list markers off, so the prose takes the
       usual marker back. */
    .markdown-body :global(ul) {
        list-style-type: disc;
    }

    .markdown-body :global(ol) {
        list-style-type: decimal;
    }

    .markdown-body :global(li) {
        margin: 0.35em 0;
    }

    .markdown-body :global(hr) {
        border: 0;
        border-top: 1px solid #e5e7eb;
        margin: 2em 0;
    }

    .markdown-body :global(img) {
        max-width: 100%;
        height: auto;
    }

    .markdown-body :global(.table-wrap) {
        margin: 1.5em 0;
        overflow-x: auto;
    }

    .markdown-body :global(table) {
        width: 100%;
        border-collapse: collapse;
        font-size: 0.875rem;
        line-height: 1.5;
    }

    .markdown-body :global(th),
    .markdown-body :global(td) {
        padding: 0.4em 0.7em;
        border-bottom: 1px solid #e5e7eb;
        text-align: left;
        vertical-align: top;
    }

    .markdown-body :global(th) {
        font-weight: 600;
        background: #f9fafb;
    }

    .markdown-body :global(td) {
        font-variant-numeric: tabular-nums;
    }

    .markdown-body :global(.footnotes) {
        margin-top: 2.5em;
        font-size: 0.875rem;
        line-height: 1.6;
        color: #4b5563;
    }

    .markdown-body :global(.footnotes-sep) {
        border: 0;
        border-top: 1px solid #e5e7eb;
        margin: 2.5em 0 1em;
    }

    .markdown-body :global(.footnote-ref) {
        font-size: 0.75em;
        line-height: 0;
    }

    .markdown-body :global(.footnote-ref a) {
        padding: 0 0.15em;
    }

    .markdown-body :global(.footnote-backref) {
        margin-left: 0.3em;
        text-decoration: none;
    }

    .book-band-title {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
    }

    .book-pager {
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        align-items: start;
        gap: 0.75rem;
        font-size: 0.8125rem;
    }

    .book-pager a {
        display: flex;
        flex-direction: column;
        gap: 0.3rem;
        color: #2563eb;
        text-decoration: none;
    }

    .book-pager-start {
        grid-column: 1;
        justify-self: start;
        align-items: flex-start;
    }

    .book-pager-center {
        grid-column: 2;
        justify-self: center;
        align-items: center;
    }

    .book-pager-end {
        grid-column: 3;
        justify-self: end;
        align-items: flex-end;
    }

    .book-pager-key {
        display: inline-block;
        padding: 0.02rem 0.3rem;
        border: 1px solid #e5e7eb;
        border-radius: 0.25rem;
        background: #fafafa;
        color: #9ca3af;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.65rem;
        line-height: 1.45;
    }

    /* Touch screens have no keyboard: keep the pager labels alone. */
    @media (hover: none) {
        .book-pager-key {
            display: none;
        }
    }

    .book-pager a:hover {
        text-decoration: underline;
    }

    .book-pager a:focus-visible {
        outline: 2px solid #2563eb;
        outline-offset: 2px;
    }
</style>
