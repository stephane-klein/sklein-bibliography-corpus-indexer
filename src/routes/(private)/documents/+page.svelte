<script>
    import { getContext, onMount, untrack } from "svelte";
    import { goto } from "$app/navigation";
    import { navigating } from "$app/state";
    import { innerHeight, innerWidth } from "svelte/reactivity/window";
    import { m } from "#lib/paraglide/messages.js";
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { DOCUMENTS_DENSITY_CONTEXT } from "#lib/shared/documents-density.js";
    import {
        DOCUMENTS_AUTO_PAGE_SIZE_MAX,
        DOCUMENTS_PAGE_SIZE_AUTO,
        DOCUMENTS_PAGE_SIZE_COOKIE,
        DOCUMENTS_PAGE_SIZE_MAX_AGE,
        DOCUMENTS_PAGE_SIZE_MIN,
        DOCUMENTS_PAGE_SIZE_OPTIONS,
        DOCUMENTS_PAGE_SIZE_PARAM,
        DOCUMENTS_PAGE_SIZE_PREFERENCE_KEY,
        normalizeDocumentsPageSizePreference,
    } from "#lib/shared/documents-page-size.js";
    import Svelecte from "svelecte";
    import DocumentsSelectionBar from "./_components/DocumentsSelectionBar.svelte";
    import SelectionCheckbox from "./_components/SelectionCheckbox.svelte";

    let { data } = $props();

    // The root layout owns the density cookie and the switch; this page reads it.
    const density = getContext(DOCUMENTS_DENSITY_CONTEXT);

    let query = $state(untrack(() => data.q));
    let title = $state(untrack(() => data.title));
    // "all" is the combo box value that means no type filter; the form maps it
    // back to an empty kind parameter.
    let kind = $state(untrack(() => data.kind || "all"));
    let content = $state(untrack(() => data.content));
    let verification = $state(untrack(() => data.verification));
    let semantic = $state(untrack(() => data.semantic));
    let authors = $state(untrack(() => [...data.authors]));

    // The checkbox selection covers the documents shown on this page. Every
    // change replaces the Set; the effect below drops the documents that
    // leave the page after a navigation or a new search.
    let selectedNanoids = $state(new Set());

    const selectedDocuments = $derived(
        (data.documents ?? []).filter((document) => selectedNanoids.has(document.nanoid)),
    );
    const hasSelection = $derived(selectedDocuments.length > 0);
    const allPageSelected = $derived(
        (data.documents?.length ?? 0) > 0 && selectedDocuments.length === data.documents.length,
    );
    const somePageSelected = $derived(hasSelection && !allPageSelected);

    $effect(() => {
        const visibleNanoids = new Set((data.documents ?? []).map((document) => document.nanoid));

        if ([...selectedNanoids].some((nanoid) => !visibleNanoids.has(nanoid))) {
            selectedNanoids = new Set([...selectedNanoids].filter((nanoid) => visibleNanoids.has(nanoid)));
        }
    });

    function toggleDocument(nanoid) {
        selectedNanoids = selectedNanoids.has(nanoid)
            ? new Set([...selectedNanoids].filter((id) => id !== nanoid))
            : new Set([...selectedNanoids, nanoid]);
    }

    function toggleAllDocuments(checked) {
        selectedNanoids = checked ? new Set((data.documents ?? []).map((document) => document.nanoid)) : new Set();
    }

    function clearSelection() {
        selectedNanoids = new Set();
    }

    // The stored choice decides whether the fit runs. It is read from
    // localStorage after mount because the server cannot see it.
    let pageSizePreference = $state(DOCUMENTS_PAGE_SIZE_AUTO);
    let preferenceReady = $state(false);

    // Elements and their heights feed the page-size fit. Svelte updates the
    // dimension bindings through ResizeObserver, so no observer is written here.
    let mainElement = $state();
    let listElement = $state();
    let formHeight = $state(0);
    let mainHeight = $state(0);
    let listHeight = $state(0);

    const FIT_MARGIN = 8;
    const FIT_DEBOUNCE_MS = 200;
    const MAX_FIT_ATTEMPTS = 2;

    // These are plain values: the fit runs after the DOM settles and compares
    // the current render with the previous one. They must not retrigger it.
    let lastLayoutKey = "";
    let lastSearchKey = "";
    let lastPage = 0;
    let lastPageSize = 0;
    let fitAttempts = 0;
    let fitCanIncrease = false;
    let fitResetPage = false;

    // A draft in the filter form must not be replaced by a page-size reload.
    // After a search submission the fields match the applied search again.
    function hasDraftChanges() {
        return (
            query !== data.q ||
            title !== data.title ||
            kind !== (data.kind || "all") ||
            content !== data.content ||
            verification !== data.verification ||
            semantic !== data.semantic ||
            JSON.stringify(authors) !== JSON.stringify(data.authors)
        );
    }

    function writePageSizeCookie(pageSize) {
        document.cookie = `${DOCUMENTS_PAGE_SIZE_COOKIE}=${pageSize}; path=/; max-age=${DOCUMENTS_PAGE_SIZE_MAX_AGE}; SameSite=Lax`;
    }

    function readStoredPageSizePreference() {
        try {
            return normalizeDocumentsPageSizePreference(
                window.localStorage.getItem(DOCUMENTS_PAGE_SIZE_PREFERENCE_KEY),
            );
        } catch {
            return DOCUMENTS_PAGE_SIZE_AUTO;
        }
    }

    function storePageSizePreference(value) {
        try {
            window.localStorage.setItem(DOCUMENTS_PAGE_SIZE_PREFERENCE_KEY, value);
        } catch {
            // A blocked localStorage keeps the choice for this visit only.
        }
    }

    // A manual change starts at page 1. A stored choice on mount keeps the
    // first visible result by mapping the current page to the new size.
    function applyPageSize(size, { resetPage }) {
        if (!Number.isInteger(size) || size < DOCUMENTS_PAGE_SIZE_MIN) {
            return;
        }

        writePageSizeCookie(size);

        if (size === data.pageSize || data.total === 0) {
            return;
        }

        const firstIndex = (data.page - 1) * data.pageSize;
        const targetPages = Math.max(1, Math.ceil(data.total / size));
        const targetPage = resetPage ? 1 : Math.min(Math.max(1, Math.floor(firstIndex / size) + 1), targetPages);

        fitAttempts = 0;
        fitCanIncrease = false;
        void goto(fitHref(targetPage, size), { replace: true, reset: false }).catch(() => {});
    }

    function changePageSizePreference(value) {
        const preference = normalizeDocumentsPageSizePreference(value);
        pageSizePreference = preference;
        storePageSizePreference(preference);

        if (preference === DOCUMENTS_PAGE_SIZE_AUTO) {
            fitAttempts = 0;
            fitCanIncrease = true;
            fitResetPage = true;
            return;
        }

        applyPageSize(Number(preference), { resetPage: true });
    }

    onMount(() => {
        const stored = readStoredPageSizePreference();

        pageSizePreference = stored;
        preferenceReady = true;

        if (stored !== DOCUMENTS_PAGE_SIZE_AUTO) {
            applyPageSize(Number(stored), { resetPage: false });
        }
    });

    // The fields hold editable drafts: they must survive a density switch,
    // which rebuilds the controller markup. Resync them when navigation
    // changes the applied search.
    $effect(() => {
        query = data.q;
        title = data.title;
        kind = data.kind || "all";
        content = data.content;
        verification = data.verification;
        semantic = data.semantic;
        authors = [...data.authors];
    });

    // The named author filter carries its own clear action. The generic clear
    // filters link stays only when another selection filter is active too.
    const hasAuthorOnlyFilter = $derived(
        data.authors.length > 0 && !data.title && !data.kind && data.verification === "all",
    );

    const authorPickerOptions = $derived(data.authorOptions.map((author) => ({ value: author, label: author })));
    const typePickerOptions = $derived([
        { value: "all", label: m.documents_filter_type_any() },
        { value: "document", label: m.documents_filter_type_documents() },
        { value: "book", label: m.documents_filter_type_books() },
    ]);
    const contentPickerOptions = $derived([
        { value: "sources", label: m.documents_filter_content_sources() },
        { value: "all", label: m.documents_filter_content_all() },
        { value: "derivatives", label: m.documents_filter_content_derivatives() },
    ]);
    const verificationPickerOptions = $derived([
        { value: "all", label: m.documents_filter_verification_all() },
        { value: "verified", label: m.documents_filter_verification_verified() },
        { value: "partial", label: m.documents_filter_verification_partial() },
        { value: "unverified", label: m.documents_filter_verification_unverified() },
    ]);
    const pageSizeOptions = $derived([
        { value: DOCUMENTS_PAGE_SIZE_AUTO, label: m.documents_page_size_auto({ min: DOCUMENTS_PAGE_SIZE_MIN }) },
        ...DOCUMENTS_PAGE_SIZE_OPTIONS.map((size) => ({ value: String(size), label: String(size) })),
    ]);

    // Svelecte announces its selection and its dropdown in a live region. These
    // messages keep that text in the page language instead of the library
    // defaults.
    function authorPickerI18n() {
        return {
            aria_label: m.documents_filter_authors(),
            empty: m.documents_filter_authors_nomatch(),
            nomatch: m.documents_filter_authors_nomatch(),
            aria_selected: (authors) =>
                authors.length === 0
                    ? ""
                    : m.documents_filter_authors_selected({ names: authors.join(", "), count: authors.length }),
            aria_listActive: (author, labelField, count) =>
                m.documents_filter_authors_list_active({ name: author[labelField], count }),
            aria_inputFocused: () => m.documents_filter_authors_input_focused(),
            aria_removeItemLabel: (author, labelField) =>
                m.documents_filter_authors_remove({ name: author[labelField] }),
        };
    }

    function pickerI18n(label) {
        return {
            aria_label: label,
            aria_selected: (labels) =>
                labels.length === 0 ? "" : m.documents_filter_option_selected({ name: labels.join(", ") }),
            aria_listActive: (option, labelField, count) =>
                m.documents_filter_option_list_active({ name: option[labelField], count }),
            aria_inputFocused: () => m.documents_filter_option_input_focused(),
        };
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

    function documentTypeLabel(document) {
        if (document.derivative_kind) {
            return derivativeKindLabel(document.derivative_kind);
        }

        return document.kind === "book" ? m.documents_type_book() : m.documents_type_document();
    }

    function documentTypeClass(document) {
        if (document.derivative_kind) {
            return "inline-flex items-center gap-1.5 rounded-sm border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-700";
        }

        return document.kind === "book"
            ? "inline-flex items-center gap-1.5 rounded-sm bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700"
            : "inline-flex items-center gap-1.5 rounded-sm border border-gray-200 bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-600";
    }

    function verificationTitle(state) {
        if (state === "verified") {
            return m.documents_verification_title_verified();
        }

        if (state === "partial") {
            return m.documents_verification_title_partial();
        }

        return m.documents_verification_title_unverified();
    }

    // Query embeddings cost a fraction of a cent, so the table shows millionths
    // of a US dollar instead of a long run of leading zeros.
    function formatMicroUsd(costUsd) {
        return new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 }).format(costUsd * 1_000_000);
    }

    function formatNumber(value) {
        return new Intl.NumberFormat(getLocale()).format(value);
    }

    function chapterPercent(stats) {
        return stats.chapterCount === 0 ? 0 : Math.round((stats.readyChapterCount / stats.chapterCount) * 100);
    }

    function vectorizationLabel(state) {
        if (state === "ready") {
            return m.documents_vectorized_yes();
        }

        if (state === "partial") {
            return m.documents_vectorized_partial();
        }

        if (state === "none") {
            return "—";
        }

        return m.documents_vectorized_no();
    }

    // The hint says why a document is not available to the semantic search:
    // no vector yet, or vectors from another model. For a book, it also gives
    // the chapter ratio and the chunk coverage behind that ratio.
    function vectorizationHint(document) {
        if (document.kind === "book") {
            return bookVectorizationHint(document);
        }

        return documentVectorizationHint(document.vectorization);
    }

    function documentVectorizationHint(state) {
        if (state === "none") {
            return m.documents_vectorized_hint_none();
        }

        if (state === "ready") {
            return m.documents_vectorized_hint_ready({ model: data.embeddingModel });
        }

        if (state === "partial") {
            return m.documents_vectorized_hint_partial({ model: data.embeddingModel });
        }

        if (state === "pending") {
            return m.documents_vectorized_hint_pending();
        }

        return m.documents_vectorized_hint_stale({ model: data.embeddingModel });
    }

    function bookVectorizationHint(document) {
        const stats = document.vectorizationStats;

        if (document.vectorization === "none") {
            return m.documents_vectorized_book_hint_none();
        }

        if (document.vectorization === "ready") {
            return m.documents_vectorized_book_hint_ready({
                chunks: formatNumber(stats.readyChunkCount),
                model: data.embeddingModel,
            });
        }

        if (document.vectorization === "partial") {
            return m.documents_vectorized_book_hint_partial({
                ready: formatNumber(stats.readyChapterCount),
                total: formatNumber(stats.chapterCount),
                percent: chapterPercent(stats),
                readyChunks: formatNumber(stats.readyChunkCount),
                chunks: formatNumber(stats.chunkCount),
                model: data.embeddingModel,
            });
        }

        if (document.vectorization === "pending") {
            return m.documents_vectorized_book_hint_pending();
        }

        return m.documents_vectorized_book_hint_stale({ model: data.embeddingModel });
    }

    function searchQuery(overrides = {}) {
        const values = {
            q: data.q,
            author: data.authors,
            title: data.title,
            kind: data.kind,
            content: data.content,
            verification: data.verification === "all" ? "" : data.verification,
            semantic: data.semantic ? "1" : "",
            page: data.page,
            [DOCUMENTS_PAGE_SIZE_PARAM]: data.pageSize,
            ...overrides,
        };

        return Object.entries(values)
            .flatMap(([key, value]) =>
                (Array.isArray(value) ? value : [value])
                    .filter((entry) => entry !== "" && entry !== null && entry !== undefined)
                    .map((entry) => `${encodeURIComponent(key)}=${encodeURIComponent(String(entry))}`),
            )
            .join("&");
    }

    function documentsHref(overrides = {}) {
        const query = searchQuery(overrides);
        return query ? `/documents/?${query}` : "/documents/";
    }

    function pageHref(page) {
        return `?${searchQuery({ page })}`;
    }

    function fitHref(page, pageSize) {
        return `?${searchQuery({ page, [DOCUMENTS_PAGE_SIZE_PARAM]: pageSize })}`;
    }

    // Arrow keys page through the results from anywhere except a field or a
    // menu. A modifier belongs to the browser or to text selection.
    function handleResultsKeydown(event) {
        if (
            event.defaultPrevented ||
            event.repeat ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            navigating.to ||
            data.totalPages <= 1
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

        if (event.key === "ArrowLeft" && data.page > 1) {
            event.preventDefault();
            void goto(pageHref(data.page - 1)).catch(() => {});
        } else if (event.key === "ArrowRight" && data.page < data.totalPages) {
            event.preventDefault();
            void goto(pageHref(data.page + 1)).catch(() => {});
        }
    }

    // Choose a page size that fills the viewport, keeping at least
    // DOCUMENTS_PAGE_SIZE_MIN rows. A window that is too short scrolls the page.
    // The rows keep their full excerpts, so a page whose rows are taller can
    // reduce the size once. A normal page navigation never increases it, which
    // would make the size oscillate between short and tall pages.
    $effect(() => {
        const viewportHeight = innerHeight.current;
        const viewportWidth = innerWidth.current;
        const mainSize = mainHeight;
        const listSize = listHeight;
        const chrome = mainSize - listSize;
        const main = mainElement;
        const list = listElement;
        const page = data.page;
        const pageSize = data.pageSize;
        const total = data.total;
        const documents = data.documents ?? [];
        const navigation = navigating;
        const formSize = formHeight;
        const preference = pageSizePreference;
        const ready = preferenceReady;

        if (
            !ready ||
            preference !== DOCUMENTS_PAGE_SIZE_AUTO ||
            !viewportHeight ||
            !Number.isInteger(pageSize) ||
            pageSize < DOCUMENTS_PAGE_SIZE_MIN ||
            !main ||
            !list ||
            formSize <= 0 ||
            mainSize <= 0 ||
            listSize <= 0 ||
            chrome <= 0 ||
            documents.length === 0 ||
            navigation.to ||
            hasDraftChanges()
        ) {
            return;
        }

        const layoutKey = `${viewportWidth ?? 0}x${viewportHeight}:${Math.round(formSize)}`;
        const searchKey = JSON.stringify([
            data.q,
            data.authors,
            data.title,
            data.kind,
            data.content,
            data.verification,
            data.semantic,
        ]);
        const pageChanged = page !== lastPage;
        const pageSizeChanged = pageSize !== lastPageSize;
        const layoutChanged = layoutKey !== lastLayoutKey;
        const searchChanged = searchKey !== lastSearchKey;

        if (searchChanged) {
            fitAttempts = 0;
            fitCanIncrease = true;
        } else if (pageChanged && !pageSizeChanged) {
            fitAttempts = 0;
            fitCanIncrease = false;
        } else if (layoutChanged && !pageSizeChanged) {
            fitAttempts = 0;
            fitCanIncrease = true;
        }

        lastLayoutKey = layoutKey;
        lastSearchKey = searchKey;
        lastPage = page;
        lastPageSize = pageSize;

        if (fitAttempts >= MAX_FIT_ATTEMPTS) {
            return;
        }

        const timer = setTimeout(() => {
            const rows = Array.from(list.children);

            if (rows.length === 0) {
                return;
            }

            const heights = rows.map((row) => row.getBoundingClientRect().height);
            const usedHeight = heights.reduce((sum, height) => sum + height, 0);
            const resetPage = fitResetPage;
            fitResetPage = false;
            const mainTop = main.getBoundingClientRect().top + window.scrollY;
            const footerHeight = document.querySelector(".page-wrap > footer")?.getBoundingClientRect().height ?? 0;
            const available = viewportHeight - mainTop - chrome - footerHeight - FIT_MARGIN;

            // Keep the largest prefix of rows whose cumulative height fits.
            let fitDown = 0;
            let consumed = 0;

            for (const height of heights) {
                if (consumed + height > available) {
                    break;
                }

                consumed += height;
                fitDown += 1;
            }

            fitDown = Math.max(DOCUMENTS_PAGE_SIZE_MIN, fitDown);

            // A resize, a new search or a new form layout may free space. A
            // page navigation only reduces, so the size stays stable.
            const allowIncrease = fitCanIncrease;
            let fitUp = pageSize;
            const hasMore = documents.length === pageSize && page * pageSize < total;

            if (allowIncrease && hasMore && usedHeight <= available) {
                const averageHeight = usedHeight / heights.length;

                if (averageHeight > 0) {
                    const extraRows = Math.floor((available - usedHeight) / averageHeight);
                    fitUp = Math.min(DOCUMENTS_AUTO_PAGE_SIZE_MAX, documents.length + extraRows);
                }
            }

            let target = usedHeight > available ? fitDown : Math.max(pageSize, fitUp);

            // Rounding, a border or a scrollbar can leave a few pixels. Removing
            // one row fixes that without chasing the exact pixel.
            if (
                target === pageSize &&
                pageSize > DOCUMENTS_PAGE_SIZE_MIN &&
                document.documentElement.scrollHeight > window.innerHeight
            ) {
                target = pageSize - 1;
            }

            if (target === pageSize) {
                return;
            }

            const targetPageSize = Math.min(DOCUMENTS_AUTO_PAGE_SIZE_MAX, Math.max(DOCUMENTS_PAGE_SIZE_MIN, target));
            const targetPages = Math.max(1, Math.ceil(total / targetPageSize));
            const firstIndex = (page - 1) * pageSize;
            const targetPage = resetPage
                ? 1
                : Math.min(Math.max(1, Math.floor(firstIndex / targetPageSize) + 1), targetPages);

            fitAttempts += 1;
            fitCanIncrease = false;
            writePageSizeCookie(targetPageSize);
            void goto(fitHref(targetPage, targetPageSize), { replace: true, reset: false }).catch(() => {});
        }, FIT_DEBOUNCE_MS);

        return () => clearTimeout(timer);
    });

    function authorHref(author) {
        return documentsHref({ author: [author], page: "" });
    }

    // pdb.snippets() returns plain text with <mark> tags around the matches.
    // It also escapes HTML entities in the matched text. Split those tags into
    // segments so Svelte renders and escapes the text, then decode the entities
    // in each text part: decoding after the split keeps a "&lt;mark&gt;" found
    // in the document from becoming a real tag.
    function snippetSegments(snippet) {
        return snippet
            .split(/(<mark>.*?<\/mark>)/gs)
            .filter((part) => part.length > 0)
            .map((part) => {
                const match = part.match(/^<mark>(.*?)<\/mark>$/s);
                return match
                    ? { text: decodeEntities(match[1]), highlighted: true }
                    : { text: decodeEntities(part), highlighted: false };
            });
    }

    const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

    function decodeEntities(text) {
        return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code) => {
            if (code.startsWith("#")) {
                const value =
                    code[1] === "x" || code[1] === "X"
                        ? Number.parseInt(code.slice(2), 16)
                        : Number.parseInt(code.slice(1), 10);

                return Number.isInteger(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : entity;
            }

            return NAMED_ENTITIES[code.toLowerCase()] ?? entity;
        });
    }
</script>

<svelte:head>
    <title>{m.documents_title()} — {m.app_name()}</title>
</svelte:head>

<svelte:window onkeydown={handleResultsKeydown} />

{#snippet authorLink(author)}
    <a
        href={authorHref(author)}
        class="action-link text-blue-600 no-underline"
        title={m.documents_author_link_action({ author })}
        aria-label={m.documents_author_link_action({ author })}
    >
        <span class="action-link-label">{author}</span>
        <span
            class="action-hint"
            aria-hidden="true"
        >
            {m.documents_author_link_hint()}
        </span>
    </a>
{/snippet}

{#snippet documentTitleLink(doc)}
    <a
        href="/documents/{doc.nanoid}/"
        class="action-link text-blue-600 no-underline"
        title={m.documents_title_link_action({ title: doc.title })}
        aria-label={m.documents_title_link_action({ title: doc.title })}
    >
        <span class="action-link-label">{doc.title}</span>
        <span
            class="action-hint"
            aria-hidden="true"
        >
            {m.documents_title_link_hint()}
        </span>
    </a>
{/snippet}

{#snippet authorFilterStatus()}
    <span class="text-gray-600">
        {data.authors.length === 1
            ? m.documents_author_filter_active_one({ names: data.authors.join(", ") })
            : m.documents_author_filter_active_many({ names: data.authors.join(", ") })}
        <span class="text-gray-300 mx-1">·</span>
        <a
            href={documentsHref({ author: [], page: "" })}
            class="text-blue-600 hover:underline"
        >
            {m.documents_author_filter_clear()}
        </a>
    </span>
{/snippet}

{#snippet filterEmpty()}
    <p class="text-sm text-gray-500 italic mt-5">{m.documents_no_filter_results()}</p>
    <p class="text-sm mt-2">
        <a
            href={documentsHref({ author: [], title: "", kind: "", verification: "", page: "" })}
            class="text-blue-600 hover:underline"
        >
            {m.documents_clear_filters()}
        </a>
        {#if data.hasQuery}
            <span class="text-gray-300 mx-1">|</span>
            <a
                href="/documents/"
                class="text-blue-600 hover:underline"
            >
                {m.documents_clear_all()}
            </a>
        {/if}
    </p>
{/snippet}

{#snippet noContentResults()}
    <p class="text-sm text-gray-500 italic mt-5">{m.documents_no_content_results({ query: data.q })}</p>
    {#if data.filtered || data.content !== "all"}
        <p class="text-sm mt-2">
            <a
                href={documentsHref({
                    author: [],
                    title: "",
                    kind: "",
                    content: "all",
                    verification: "",
                    page: "",
                })}
                class="text-blue-600 hover:underline"
            >
                {m.documents_search_all_corpus()}
            </a>
            {#if data.filtered}
                <span class="text-gray-300 mx-1">|</span>
                <a
                    href={documentsHref({ q: "", semantic: "", page: "" })}
                    class="text-blue-600 hover:underline"
                >
                    {m.documents_view_selection()}
                </a>
            {/if}
        </p>
    {:else}
        <p class="text-sm text-gray-600 mt-3">{m.documents_try_title_author()}</p>
        <p class="text-sm mt-2">
            <a
                href={documentsHref({ q: "", semantic: "", page: "" })}
                class="text-blue-600 hover:underline"
            >
                {m.documents_search_clear()}
            </a>
        </p>
    {/if}
{/snippet}

{#snippet selectionStatus()}
    {m.documents_count({ count: data.selectionTotal })}
    {m.documents_selection_suffix()}
    {#if !hasAuthorOnlyFilter}
        · <a
            href={documentsHref({ author: [], title: "", kind: "", verification: "", page: "" })}
            class="text-blue-600 hover:underline"
        >
            {data.authors.length > 0 ? m.documents_clear_all_filters() : m.documents_clear_filters()}
        </a>
    {/if}
{/snippet}

{#snippet contentInput()}
    <input
        type="search"
        id="q"
        name="q"
        bind:value={query}
        placeholder={m.documents_search_placeholder()}
        autocomplete="off"
        class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
    />
{/snippet}

{#snippet searchButton()}
    <button
        type="submit"
        class="px-4 py-1.5 rounded-sm text-sm font-semibold cursor-pointer border border-blue-600 bg-blue-600 text-white hover:bg-blue-700 hover:border-blue-700"
    >
        {m.documents_search_submit()}
    </button>
{/snippet}

{#snippet semanticCheckbox(extraClass)}
    <label class="flex items-center gap-2 text-sm text-gray-700 {extraClass}">
        <input
            type="checkbox"
            name="semantic"
            value="1"
            bind:checked={semantic}
            aria-describedby={density.dense ? undefined : "search-help"}
            class="h-4 w-4 rounded border-gray-300 text-blue-600 focus:outline-2 focus:outline-blue-600"
        />
        {m.documents_semantic_label()}
    </label>
{/snippet}

{#snippet authorsControl()}
    <div class="filter-picker">
        <Svelecte
            name="author"
            inputId="authors"
            options={authorPickerOptions}
            bind:value={authors}
            multiple
            clearable
            closeAfterSelect
            strictMode={false}
            placeholder={m.documents_filter_authors_placeholder()}
            i18n={authorPickerI18n()}
        />
    </div>
{/snippet}

{#snippet titleInput()}
    <input
        type="text"
        id="title"
        name="title"
        bind:value={title}
        autocomplete="off"
        class="w-full px-2 py-1.5 border border-gray-300 rounded-sm text-sm text-gray-900 bg-white focus:outline-2 focus:outline-blue-600 focus:border-blue-600"
    />
{/snippet}

{#snippet typeSelect()}
    <div class="filter-picker static-picker">
        <Svelecte
            inputId="kind"
            options={typePickerOptions}
            bind:value={kind}
            searchable={false}
            placeholder={m.documents_filter_type_any()}
            i18n={pickerI18n(m.documents_filter_type())}
        />
        <input
            type="hidden"
            name="kind"
            value={kind === "all" ? "" : kind}
        />
    </div>
{/snippet}

{#snippet contentSelect()}
    <div class="filter-picker static-picker">
        <Svelecte
            inputId="content"
            name="content"
            options={contentPickerOptions}
            bind:value={content}
            searchable={false}
            placeholder={m.documents_filter_content_sources()}
            i18n={pickerI18n(m.documents_filter_content())}
        />
    </div>
{/snippet}

{#snippet verificationSelect()}
    <div class="filter-picker static-picker">
        <Svelecte
            inputId="verification"
            name="verification"
            options={verificationPickerOptions}
            bind:value={verification}
            searchable={false}
            placeholder={m.documents_filter_verification_all()}
            i18n={pickerI18n(m.documents_filter_verification())}
        />
    </div>
{/snippet}

{#snippet verificationDot(state)}
    <span
        class={state === "verified"
            ? "inline-block h-2 w-2 shrink-0 self-center rounded-full bg-green-500"
            : state === "partial"
              ? "inline-block h-2 w-2 shrink-0 self-center rounded-full bg-amber-400"
              : "inline-block h-2 w-2 shrink-0 self-center rounded-full bg-gray-300"}
        title={verificationTitle(state)}
        role="img"
        aria-label={verificationTitle(state)}
    ></span>
{/snippet}

{#snippet filterButton()}
    <button
        type="submit"
        class="px-4 py-1.5 rounded-sm text-sm font-semibold cursor-pointer border border-blue-600 bg-white text-blue-600 hover:bg-blue-50"
    >
        {m.documents_filter_submit()}
    </button>
{/snippet}

<!-- The pagination sits above the results so it stays visible while the page
     size fits the viewport. It shares the results header with the count. -->
{#snippet resultsControls()}
    {#if data.totalPages > 1}
        <nav
            class="pagination flex flex-wrap items-center gap-2"
            aria-keyshortcuts="ArrowLeft ArrowRight"
        >
            {#if data.page > 1}
                <a
                    href={pageHref(1)}
                    class="text-blue-600 no-underline hover:underline"
                >
                    {m.documents_page_first()}
                </a>
                <a
                    href={pageHref(data.page - 1)}
                    class="text-blue-600 no-underline hover:underline"
                >
                    {m.documents_page_prev()}
                </a>
            {:else}
                <span class="text-gray-400">{m.documents_page_first()}</span>
                <span class="text-gray-400">{m.documents_page_prev()}</span>
            {/if}
            <span class="text-gray-300 mx-1">|</span>
            <span class="text-gray-500">{m.documents_page_info({ page: data.page, total: data.totalPages })}</span>
            <span class="text-gray-300 mx-1">|</span>
            {#if data.page < data.totalPages}
                <a
                    href={pageHref(data.page + 1)}
                    class="text-blue-600 no-underline hover:underline"
                >
                    {m.documents_page_next()}
                </a>
                <a
                    href={pageHref(data.totalPages)}
                    class="text-blue-600 no-underline hover:underline"
                >
                    {m.documents_page_last()}
                </a>
            {:else}
                <span class="text-gray-400">{m.documents_page_next()}</span>
                <span class="text-gray-400">{m.documents_page_last()}</span>
            {/if}
        </nav>

        <span class="text-gray-300">|</span>

        <span class="hidden items-center gap-4 xl:flex">
            <span class="flex items-center gap-1.5 text-[13px] text-gray-500">
                {m.documents_keyboard_shortcuts()}
                <kbd>←</kbd>
                <kbd>→</kbd>
                {m.documents_keyboard_change_page()}
            </span>
            <span class="text-gray-300">|</span>
        </span>
    {/if}
    <label
        for="page-size"
        class="flex items-center gap-2 text-gray-600"
    >
        {m.documents_page_size_label()}
        <div class="filter-picker static-picker page-size-picker">
            <Svelecte
                inputId="page-size"
                options={pageSizeOptions}
                value={pageSizePreference}
                emitValues
                searchable={false}
                onChange={(value) => changePageSizePreference(value)}
                i18n={pickerI18n(m.documents_page_size_label())}
            />
        </div>
    </label>
{/snippet}

<main
    class="page px-5 pt-5 pb-10"
    bind:this={mainElement}
    bind:clientHeight={mainHeight}
>
    <h1 class="sr-only">{m.documents_title()}</h1>

    <form
        method="GET"
        action="/documents/"
        bind:clientHeight={formHeight}
    >
        <input
            type="hidden"
            name={DOCUMENTS_PAGE_SIZE_PARAM}
            value={data.pageSize}
        />
        <input
            type="hidden"
            name="search"
            value="1"
        />
        {#if density.dense}
            <div class="dense-form">
                <div class="dense-row">
                    <label
                        for="q"
                        class="dense-label"
                    >
                        {m.documents_filter_search()}
                    </label>
                    <div class="dense-control">{@render contentInput()}</div>
                    <div class="dense-actions">
                        {@render semanticCheckbox("")}
                        {@render searchButton()}
                    </div>
                </div>
                <div class="dense-fields">
                    <label
                        for="kind"
                        class="dense-label"
                    >
                        {m.documents_filter_type()}
                    </label>
                    <div class="dense-control">{@render typeSelect()}</div>
                    <div></div>

                    <label
                        for="content"
                        class="dense-label"
                    >
                        {m.documents_filter_content()}
                    </label>
                    <div class="dense-control">{@render contentSelect()}</div>
                    <div></div>

                    <label
                        for="verification"
                        class="dense-label"
                    >
                        {m.documents_filter_verification()}
                    </label>
                    <div class="dense-control">{@render verificationSelect()}</div>
                    <div></div>

                    <label
                        for="authors"
                        class="dense-label"
                    >
                        {m.documents_filter_authors()}
                    </label>
                    <div class="dense-control">{@render authorsControl()}</div>
                    <div></div>

                    <label
                        for="title"
                        class="dense-label"
                    >
                        {m.documents_filter_title()}
                    </label>
                    <div class="dense-control">{@render titleInput()}</div>
                    <div class="dense-actions">{@render filterButton()}</div>
                </div>
            </div>
        {:else}
            <div class="mb-4">
                <label
                    for="q"
                    class="block text-sm font-semibold mb-1"
                >
                    {data.filtered
                        ? m.documents_search_label_filtered({ count: data.selectionTotal })
                        : m.documents_search_label({ count: data.selectionTotal })}
                </label>
                <div class="flex flex-wrap items-end gap-2">
                    <div class="grow min-w-0">{@render contentInput()}</div>
                    {@render searchButton()}
                </div>
                <p
                    id="search-help"
                    class="text-xs text-gray-500 mt-1"
                >
                    {m.documents_search_help()}
                </p>
                {@render semanticCheckbox("mt-2")}
            </div>

            <div class="pt-3.5 border-t border-gray-200 mb-1">
                <span class="block text-sm font-semibold mb-1">
                    {m.documents_filters_label()}
                    <span class="font-normal text-gray-500">{m.documents_filters_optional()}</span>
                </span>
                <div class="filter-fields">
                    <div class="filter-taxonomy">
                        <div class="filter-type">
                            <label
                                for="kind"
                                class="block text-xs font-semibold mb-1 text-gray-700"
                            >
                                {m.documents_filter_type()}
                            </label>
                            {@render typeSelect()}
                        </div>
                        <div class="filter-content">
                            <label
                                for="content"
                                class="block text-xs font-semibold mb-1 text-gray-700"
                            >
                                {m.documents_filter_content()}
                            </label>
                            {@render contentSelect()}
                        </div>
                        <div class="filter-verification">
                            <label
                                for="verification"
                                class="block text-xs font-semibold mb-1 text-gray-700"
                            >
                                {m.documents_filter_verification()}
                            </label>
                            {@render verificationSelect()}
                        </div>
                    </div>
                    <div class="filter-authors">
                        <label
                            for="authors"
                            class="block text-xs font-semibold mb-1 text-gray-700"
                        >
                            {m.documents_filter_authors()}
                        </label>
                        {@render authorsControl()}
                    </div>
                    <div class="filter-title">
                        <label
                            for="title"
                            class="block text-xs font-semibold mb-1 text-gray-700"
                        >
                            {m.documents_filter_title()}
                        </label>
                        {@render titleInput()}
                    </div>
                    <div class="filter-submit">{@render filterButton()}</div>
                </div>
                <p class="text-xs text-gray-500 mt-1">{m.documents_filters_help()}</p>
            </div>
        {/if}
    </form>

    {#if data.hasQuery}
        {#if data.semanticError}
            <p class="text-xs text-amber-700 mt-2">
                <!-- filtered-out and no-matches also mean no vectorized passage matched. -->
                {data.semanticError === "unavailable"
                    ? m.documents_semantic_fallback()
                    : m.documents_semantic_no_vectors()}
            </p>
        {/if}

        {#if data.total > 0}
            <div class="mt-6 overflow-hidden rounded-sm border border-gray-200 bg-white">
                <div
                    class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-gray-200 bg-gray-50 px-3 py-2 text-[13px]"
                >
                    <div class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                        <label class="flex cursor-pointer items-center gap-1.5 text-[13px] text-gray-700">
                            <SelectionCheckbox
                                checked={allPageSelected}
                                indeterminate={somePageSelected}
                                label={m.documents_selection_select_all_aria({ count: data.documents.length })}
                                onchange={toggleAllDocuments}
                            />
                            {m.documents_selection_select_all()}
                        </label>
                        <span
                            class="text-gray-300"
                            aria-hidden="true"
                        >
                            ·
                        </span>
                        <h2 class="text-[13px] font-normal text-gray-500">
                            {m.documents_count({ count: data.total })}
                            {#if data.filtered}
                                {m.documents_results_selection_suffix({ selection: data.selectionTotal })}
                            {/if}
                            {m.documents_sorted_relevance({ count: data.total })}
                            {#if data.hybrid}
                                <span
                                    class="ml-2 rounded-sm bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700"
                                >
                                    {m.documents_hybrid_badge()}
                                </span>
                            {/if}
                            {#if data.semanticMeta}
                                <span class="ml-2">
                                    {#if data.semanticMeta.source === "cache"}
                                        {m.documents_semantic_cache_hit()}
                                    {:else if !data.semanticMeta.tokens}
                                        {m.documents_semantic_generated_no_usage()}
                                    {:else if data.semanticMeta.costUsd === null}
                                        {m.documents_semantic_generated_unpriced({
                                            tokens: data.semanticMeta.tokens,
                                        })}
                                    {:else}
                                        {m.documents_semantic_generated({
                                            tokens: data.semanticMeta.tokens,
                                            cost: formatMicroUsd(data.semanticMeta.costUsd),
                                        })}
                                    {/if}
                                </span>
                            {/if}
                        </h2>
                        {#if data.authors.length > 0}
                            {@render authorFilterStatus()}
                        {/if}
                        <span class="text-[13px] text-gray-500">
                            {#if data.filtered && !hasAuthorOnlyFilter}
                                <a
                                    href={documentsHref({
                                        author: [],
                                        title: "",
                                        kind: "",
                                        verification: "",
                                        page: "",
                                    })}
                                    class="text-blue-600 hover:underline"
                                >
                                    {data.authors.length > 0
                                        ? m.documents_clear_all_filters()
                                        : m.documents_clear_filters()}
                                </a>
                                ·
                            {/if}
                            <a
                                href={documentsHref({ q: "", semantic: "", page: "" })}
                                class="text-blue-600 hover:underline"
                            >
                                {m.documents_search_clear()}
                            </a>
                        </span>
                    </div>
                    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
                        {@render resultsControls()}
                    </div>
                </div>

                {#if hasSelection}
                    <DocumentsSelectionBar
                        documents={selectedDocuments}
                        onClear={clearSelection}
                    />
                {/if}

                <ol
                    class="list-none m-0 p-0"
                    bind:this={listElement}
                    bind:clientHeight={listHeight}
                >
                    {#each data.documents as document (document.nanoid)}
                        <li
                            class="flex gap-2.5 px-3 py-3.5 border-b border-gray-200 last:border-0 {selectedNanoids.has(
                                document.nanoid,
                            )
                                ? 'bg-blue-50'
                                : 'hover:bg-gray-50'}"
                        >
                            <div class="pt-0.5">
                                <SelectionCheckbox
                                    checked={selectedNanoids.has(document.nanoid)}
                                    label={m.documents_selection_select_document({ title: document.title })}
                                    onchange={() => toggleDocument(document.nanoid)}
                                />
                            </div>
                            <div class="min-w-0 flex-1">
                                <p
                                    class="text-sm font-semibold leading-snug mb-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-1"
                                >
                                    {@render documentTitleLink(document)}
                                    {@render verificationDot(document.verification_state)}
                                </p>
                                <div class="text-xs text-gray-500">
                                    {#if document.derivative_kind}
                                        <span class={documentTypeClass(document)}>{documentTypeLabel(document)}</span>
                                        <span class="text-gray-400 px-1">·</span>
                                    {/if}
                                    {#each document.authors as author, index (index)}
                                        {index > 0 ? ", " : ""}{@render authorLink(author)}
                                    {/each}
                                    {#if document.authors.length > 0}<span class="text-gray-400 px-1">·</span>{/if}
                                    {document.original_published_date ?? "—"}
                                    <span class="text-gray-400 px-1">·</span>
                                    {#if document.source_url}
                                        <a
                                            href={document.source_url}
                                            class="text-blue-600 no-underline hover:underline"
                                        >
                                            {m.documents_source_link()}
                                        </a>
                                    {:else if document.source_kind === "epub"}
                                        <span
                                            class="inline-block rounded-sm border border-gray-200 bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-600"
                                        >
                                            {m.documents_source_epub()}
                                        </span>
                                    {:else if document.source_kind === "pdf"}
                                        <span
                                            class="inline-block rounded-sm border border-gray-200 bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-600"
                                        >
                                            {m.documents_source_pdf()}
                                        </span>
                                    {:else}
                                        <span class="text-gray-400">—</span>
                                    {/if}
                                    {#if document.vectorRank || document.bm25Rank}
                                        <span class="text-gray-400 px-1">·</span>
                                        <span class="text-gray-600">
                                            {#if document.vectorRank}
                                                {document.bm25Rank
                                                    ? m.documents_rank_both({
                                                          bm25: document.bm25Rank,
                                                          vector: document.vectorRank,
                                                      })
                                                    : m.documents_rank_vector({ vector: document.vectorRank })}
                                            {:else}
                                                {m.documents_rank_bm25({ bm25: document.bm25Rank })}
                                            {/if}
                                        </span>
                                    {/if}
                                </div>
                                {#if document.bestChunk}
                                    <p class="text-xs text-gray-500 mt-1 truncate">{document.bestChunk.heading_path}</p>
                                    <p class="text-sm leading-relaxed text-gray-700">{document.bestChunk.content}</p>
                                {:else}
                                    {#each document.snippets ?? [] as snippet, snippetIndex (snippetIndex)}
                                        <p class="text-sm leading-relaxed text-gray-700 mt-1">
                                            {#each snippetSegments(snippet) as segment, segmentIndex (segmentIndex)}
                                                {#if segment.highlighted}<mark>
                                                        {segment.text}
                                                    </mark>{:else}{segment.text}{/if}
                                            {/each}
                                        </p>
                                    {/each}
                                {/if}
                            </div>
                        </li>
                    {/each}
                </ol>
            </div>
        {:else if data.filtered && data.selectionTotal === 0}
            {@render filterEmpty()}
        {:else}
            {@render noContentResults()}
        {/if}
    {:else if data.filtered && data.selectionTotal === 0}
        {@render filterEmpty()}
    {:else if data.corpusTotal === 0}
        <p class="text-sm text-gray-500 italic mt-5">{m.documents_empty()}</p>
    {:else if data.selectionTotal === 0 && data.content !== "all"}
        <p class="text-sm text-gray-500 italic mt-5">{m.documents_empty_content_scope()}</p>
        <p class="text-sm mt-2">
            <a
                href={documentsHref({ content: "all", page: "" })}
                class="text-blue-600 hover:underline"
            >
                {m.documents_show_all_content()}
            </a>
        </p>
    {:else}
        <div class="mt-6 overflow-hidden rounded-sm border border-gray-200 bg-white">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 text-[13px]">
                <span class="text-gray-500">{m.documents_count({ count: data.total })}</span>
                {#if data.authors.length > 0}
                    {@render authorFilterStatus()}
                {/if}
                <div class="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2">
                    {@render resultsControls()}
                </div>
            </div>

            {#if hasSelection}
                <DocumentsSelectionBar
                    documents={selectedDocuments}
                    onClear={clearSelection}
                />
            {/if}

            <div class="overflow-x-auto">
                <table class="w-full text-sm border-collapse table-fixed">
                    <colgroup>
                        <col class="w-11" />
                        <col class="w-28" />
                        <col class="w-32" />
                        <col class="w-36 lg:w-52 xl:w-72" />
                        <col />
                        <col class="w-24" />
                        <col class="w-20" />
                    </colgroup>
                    <thead class={hasSelection ? "bg-gray-50" : "border-t border-gray-200 bg-gray-50"}>
                        <tr>
                            <th
                                class="px-3 py-2 border-b border-gray-200 align-middle text-left"
                                scope="col"
                            >
                                <SelectionCheckbox
                                    checked={allPageSelected}
                                    indeterminate={somePageSelected}
                                    label={m.documents_selection_select_all_aria({ count: data.documents.length })}
                                    onchange={toggleAllDocuments}
                                />
                            </th>
                            <th
                                class="cursor-help text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 py-2 pr-2 border-b border-gray-200"
                                scope="col"
                                title={m.documents_column_original_date()}
                            >
                                {m.documents_column_published_on()}
                            </th>
                            <th
                                scope="col"
                                class="whitespace-nowrap text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 py-2 pr-2 border-b border-gray-200"
                            >
                                {m.documents_column_type()}
                            </th>
                            <th
                                class="whitespace-nowrap text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 py-2 pr-2 border-b border-gray-200"
                                scope="col"
                            >
                                {m.documents_column_authors()}
                            </th>
                            <th
                                scope="col"
                                class="text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 py-2 pr-2 border-b border-gray-200"
                            >
                                <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                                    <span>{m.documents_column_title()}</span>
                                    {#if data.filtered}
                                        <span
                                            class="ml-auto text-xs font-normal normal-case tracking-normal text-gray-600"
                                        >
                                            {@render selectionStatus()}
                                        </span>
                                    {/if}
                                </div>
                            </th>
                            <th
                                scope="col"
                                class="cursor-help whitespace-nowrap text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 py-2 pr-2 border-b border-gray-200"
                                title={m.documents_column_vectorized_title()}
                            >
                                {m.documents_column_vectorized()}
                            </th>
                            <th
                                scope="col"
                                class="whitespace-nowrap text-right text-[11px] font-semibold uppercase tracking-wider text-gray-500 py-2 pr-3 border-b border-gray-200"
                            >
                                {m.documents_column_source()}
                            </th>
                        </tr>
                    </thead>
                    <tbody
                        bind:this={listElement}
                        bind:clientHeight={listHeight}
                    >
                        {#each data.documents as doc (doc.nanoid)}
                            <tr class={selectedNanoids.has(doc.nanoid) ? "bg-blue-50" : "hover:bg-gray-50"}>
                                <td class="px-3 py-1.5 border-b border-gray-200 align-top">
                                    <div class="pt-0.5">
                                        <SelectionCheckbox
                                            checked={selectedNanoids.has(doc.nanoid)}
                                            label={m.documents_selection_select_document({ title: doc.title })}
                                            onchange={() => toggleDocument(doc.nanoid)}
                                        />
                                    </div>
                                </td>
                                <td
                                    class="py-1.5 pr-2 border-b border-gray-200 align-top text-gray-500 whitespace-nowrap"
                                >
                                    {doc.original_published_date ?? "—"}
                                </td>
                                <td class="py-1.5 pr-2 border-b border-gray-200 align-top whitespace-nowrap">
                                    <span class={documentTypeClass(doc)}>
                                        {@render verificationDot(doc.verification_state)}
                                        {documentTypeLabel(doc)}
                                    </span>
                                </td>
                                <td class="py-1.5 pr-2 border-b border-gray-200 align-top break-words">
                                    {#if doc.authors.length > 0}
                                        {#each doc.authors as author, index (index)}
                                            {index > 0 ? ", " : ""}{@render authorLink(author)}
                                        {/each}
                                    {:else}
                                        —
                                    {/if}
                                </td>
                                <td class="py-1.5 pr-2 border-b border-gray-200 align-top">
                                    {@render documentTitleLink(doc)}
                                </td>
                                <td
                                    class="py-1.5 pr-2 border-b border-gray-200 align-top whitespace-nowrap text-[11px] text-gray-600"
                                    title={vectorizationHint(doc)}
                                >
                                    {#if doc.kind === "book" && doc.vectorizationStats?.chapterCount > 0}
                                        {formatNumber(doc.vectorizationStats.readyChapterCount)} / {formatNumber(
                                            doc.vectorizationStats.chapterCount,
                                        )}
                                    {:else}
                                        {vectorizationLabel(doc.vectorization)}
                                    {/if}
                                    {#if doc.vectorization === "none" || doc.kind === "book"}
                                        <span class="sr-only">{vectorizationHint(doc)}</span>
                                    {/if}
                                </td>
                                <td class="py-1.5 pr-3 border-b border-gray-200 align-top text-right whitespace-nowrap">
                                    {#if doc.source_url}
                                        <a
                                            href={doc.source_url}
                                            class="text-xs text-gray-500 no-underline hover:text-blue-600 hover:underline"
                                        >
                                            {m.documents_source_link()}
                                        </a>
                                    {:else if doc.source_kind === "epub"}
                                        <span
                                            class="inline-block rounded-sm border border-gray-200 bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-600"
                                        >
                                            {m.documents_source_epub()}
                                        </span>
                                    {:else if doc.source_kind === "pdf"}
                                        <span
                                            class="inline-block rounded-sm border border-gray-200 bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-600"
                                        >
                                            {m.documents_source_pdf()}
                                        </span>
                                    {:else}
                                        <span class="text-gray-400">—</span>
                                    {/if}
                                </td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>
        </div>
    {/if}
</main>

<style>
    :global(mark) {
        background: #fef08a;
        color: inherit;
        padding: 0 1px;
    }

    kbd {
        padding: 1px 5px;
        border: 1px solid #d1d5db;
        border-bottom-width: 2px;
        border-radius: 3px;
        background: #f3f4f6;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px;
        color: #4b5563;
    }

    tbody tr:last-child td {
        border-bottom: 0;
    }

    .action-hint {
        display: none;
        color: #9ca3af;
        font-size: 11px;
        font-weight: 400;
        white-space: nowrap;
    }

    .action-link:hover .action-link-label,
    .action-link:focus-visible .action-link-label {
        text-decoration: underline;
    }

    .action-link:hover .action-hint,
    .action-link:focus-visible .action-hint {
        display: inline;
    }

    .filter-picker {
        --sv-min-height: 34px;
        --sv-border: 1px solid #d1d5db;
        --sv-border-radius: 3px;
        --sv-bg: #fff;
        --sv-control-bg: #fff;
        --sv-placeholder-color: #9ca3af;
        --sv-icon-color: #9ca3af;
        --sv-icon-color-hover: #4b5563;
        --sv-icon-size: 16px;
        --sv-general-padding: 8px;
        --sv-selection-gap: 6px;
        --sv-item-selected-bg: #f3f4f6;
        --sv-item-btn-bg: #f3f4f6;
        --sv-item-btn-bg-hover: #e5e7eb;
        --sv-dropdown-border: 1px solid #d1d5db;
        --sv-dropdown-shadow: none;
        --sv-dropdown-active-bg: #eff6ff;
        --sv-dropdown-selected-bg: #eff6ff;
        font-size: 14px;
    }

    /* The four pickers share one skin: same height, same border, same 16px
       chevron and same focus ring. */
    .filter-picker :global(.sv-control--selection) {
        padding-left: 8px;
    }

    /* With no author selected, Svelecte still reserves the clear button and
       its separator. Hiding both keeps the chevron aligned with the other
       pickers. */
    .filter-picker :global(.svelecte.is-empty .sv-btn-separator),
    .filter-picker :global(.svelecte.is-empty .sv-btn-indicator[data-action="deselect"]) {
        display: none;
    }

    .filter-picker :global(.svelecte.is-focused .sv-control) {
        outline: 2px solid #2563eb;
        outline-offset: -1px;
        border-color: #2563eb;
    }

    /* The type, content and page-size pickers are not searchable. Svelecte
       still focuses their internal read-only input, which would show a caret
       and a text cursor. */
    .static-picker :global(.sv-input--text) {
        caret-color: transparent;
        cursor: pointer;
    }

    /* The page-size picker keeps the compact scale of the results header. */
    .page-size-picker {
        --sv-min-height: 30px;
        --sv-icon-size: 14px;
        --sv-general-padding: 7px;
        --sv-selection-gap: 4px;
        width: 15rem;
        max-width: 100%;
        font-size: 13px;
    }

    .page-size-picker :global(.sv-control--selection) {
        padding-left: 6px;
    }

    /* Type and Content share the first row. The second column reserves the
       width of the Filter button, so the Authors picker ends where the Title
       input ends. */
    .filter-fields {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: end;
        gap: 0.75rem;
    }

    .filter-fields > div {
        min-width: 0;
    }

    .filter-taxonomy {
        grid-column: 1;
        grid-row: 1;
        display: flex;
        flex-wrap: wrap;
        gap: 0.75rem;
    }

    /* Wide enough for "Seulement les documents" even while the control has
       focus, when Svelecte also lays out its input. */
    .filter-type,
    .filter-content,
    .filter-verification {
        flex: 0 1 20rem;
        min-width: 0;
    }

    .filter-authors {
        grid-column: 1;
        grid-row: 2;
    }

    .filter-title {
        grid-column: 1;
        grid-row: 3;
    }

    .filter-submit {
        grid-column: 2;
        grid-row: 3;
    }

    @media (max-width: 768px) {
        .filter-fields {
            grid-template-columns: minmax(0, 1fr);
        }

        .filter-submit {
            grid-column: 1;
            grid-row: 4;
        }
    }

    .dense-form {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
    }

    .dense-row {
        display: grid;
        grid-template-columns: 7rem minmax(0, 1fr) auto;
        align-items: center;
        gap: 0.5rem;
    }

    /* Auteurs and Titre share one grid: the picker then ends where the title
       input ends, before the action column sized by the Filter button. */
    .dense-fields {
        display: grid;
        grid-template-columns: 7rem minmax(0, 1fr) auto;
        align-items: center;
        gap: 0.5rem;
        padding-top: 0.75rem;
        border-top: 1px solid #e5e7eb;
    }

    .dense-label {
        font-size: 14px;
        font-weight: 600;
        color: #111827;
    }

    .dense-control {
        min-width: 0;
    }

    .dense-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: flex-end;
        gap: 0.5rem;
    }

    @media (max-width: 768px) {
        .dense-row,
        .dense-fields {
            grid-template-columns: minmax(0, 1fr);
        }

        .dense-fields > div:empty {
            display: none;
        }

        .dense-label {
            margin-bottom: 0.125rem;
        }

        .dense-actions {
            justify-content: flex-start;
        }
    }
</style>
