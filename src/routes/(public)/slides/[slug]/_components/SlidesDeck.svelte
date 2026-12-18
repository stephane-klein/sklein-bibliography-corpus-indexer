<script>
    import { browser } from "$app/env";
    import { goto } from "$app/navigation";
    import { onMount } from "svelte";
    import { fly } from "svelte/transition";
    import { m } from "#lib/paraglide/messages.js";
    import { slideHash, slideIndexFromHash } from "#lib/shared/slide-hash.js";

    let { slides, title, lang, returnUrl } = $props();

    let index = $state(0);
    let direction = $state(1);
    let deck = $state(null);
    let reducedMotion = $state(browser && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    let fullscreenSupported = $state(false);
    let isFullscreen = $state(false);
    let topBar = $state(null);
    let bottomBar = $state(null);
    let contentViewport = $state(null);
    let scale = $state(1);
    let controlsVisible = $state(true);
    let hideControlsTimer = null;
    let pointerStart = null;

    const SLIDE_WIDTH = 1280;
    const SLIDE_HEIGHT = 720;
    const CONTROLS_HIDE_DELAY_MS = 2500;
    const count = $derived(slides.length);
    const current = $derived(slides[index]);
    const transitionDuration = $derived(reducedMotion ? 0 : 220);

    onMount(() => {
        applyLocationHash();
        window.addEventListener("hashchange", applyLocationHash);

        return () => window.removeEventListener("hashchange", applyLocationHash);
    });

    $effect(() => {
        deck?.focus();
    });

    $effect(() => {
        if (!browser) {
            return;
        }

        const media = window.matchMedia("(prefers-reduced-motion: reduce)");
        const update = () => {
            reducedMotion = media.matches;
        };

        update();
        media.addEventListener("change", update);

        return () => media.removeEventListener("change", update);
    });

    $effect(() => {
        const target = deck;

        if (!browser || !target) {
            return;
        }

        fullscreenSupported = Boolean(document.fullscreenEnabled && target.requestFullscreen);

        const update = () => {
            isFullscreen = document.fullscreenElement === target;
        };

        update();
        document.addEventListener("fullscreenchange", update);

        return () => {
            document.removeEventListener("fullscreenchange", update);

            if (document.fullscreenElement === target) {
                document.exitFullscreen().catch(() => {});
            }
        };
    });

    $effect(() => {
        const target = contentViewport;

        if (!browser || !target) {
            return;
        }

        const update = () => {
            const width = target.clientWidth;
            const height = target.clientHeight;

            if (width <= 0 || height <= 0) {
                return;
            }

            scale = Math.min(width / SLIDE_WIDTH, height / SLIDE_HEIGHT);
        };

        update();

        if (typeof ResizeObserver === "undefined") {
            window.addEventListener("resize", update);
            return () => window.removeEventListener("resize", update);
        }

        const observer = new ResizeObserver(update);
        observer.observe(target);

        return () => observer.disconnect();
    });

    $effect(() => {
        if (!browser) {
            return;
        }

        if (isFullscreen) {
            showControls();
        } else {
            clearHideTimer();
            controlsVisible = true;
        }
    });

    $effect(() => {
        return () => clearHideTimer();
    });

    function writeSlideHash(target) {
        if (!browser) {
            return;
        }

        const nextHash = slideHash(target);

        if (window.location.hash === nextHash) {
            return;
        }

        const url = `${window.location.pathname}${window.location.search}${nextHash}`;
        void goto(url, { shallow: true, replace: true, reset: false }).catch(() => {});
    }

    function applyLocationHash() {
        const target = window.location.hash === "" ? 0 : slideIndexFromHash(window.location.hash, count);

        if (target === null || target === index) {
            return;
        }

        direction = target > index ? 1 : -1;
        index = target;
    }

    function goTo(target) {
        const next = Math.max(0, Math.min(count - 1, target));

        if (next === index) {
            return;
        }

        direction = next > index ? 1 : -1;
        index = next;
        writeSlideHash(next);
    }

    function previous() {
        goTo(index - 1);
    }

    function next() {
        goTo(index + 1);
    }

    function clearHideTimer() {
        if (hideControlsTimer !== null) {
            clearTimeout(hideControlsTimer);
            hideControlsTimer = null;
        }
    }

    function scheduleHideControls() {
        clearHideTimer();

        if (!isFullscreen) {
            return;
        }

        hideControlsTimer = setTimeout(() => {
            hideControlsTimer = null;

            if (!isFullscreen) {
                controlsVisible = true;
                return;
            }

            const active = document.activeElement;

            if (active && active !== deck && deck?.contains(active) && active.matches?.(":focus-visible")) {
                return;
            }

            controlsVisible = false;
        }, CONTROLS_HIDE_DELAY_MS);
    }

    function showControls() {
        controlsVisible = true;
        scheduleHideControls();
    }

    function keepControlsVisible() {
        if (!isFullscreen) {
            return;
        }

        controlsVisible = true;
        clearHideTimer();
    }

    function onFocusIn(event) {
        if (!isFullscreen) {
            return;
        }

        if (topBar?.contains(event.target) || bottomBar?.contains(event.target)) {
            keepControlsVisible();
        }
    }

    function onFocusOut(event) {
        if (!isFullscreen) {
            return;
        }

        const wasInControls = topBar?.contains(event.target) || bottomBar?.contains(event.target);
        const staysInControls = topBar?.contains(event.relatedTarget) || bottomBar?.contains(event.relatedTarget);

        if (wasInControls && !staysInControls) {
            scheduleHideControls();
        }
    }

    async function toggleFullscreen() {
        if (!browser || !deck || !fullscreenSupported) {
            return;
        }

        try {
            if (document.fullscreenElement === deck) {
                await document.exitFullscreen();
            } else {
                await deck.requestFullscreen();
            }
        } catch {
            isFullscreen = document.fullscreenElement === deck;
        }
    }

    function onKeydown(event) {
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
            return;
        }

        const target = event.target;
        const tag = target?.tagName;

        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
            return;
        }

        switch (event.key) {
            case "ArrowRight":
            case "ArrowDown":
            case "PageDown":
                event.preventDefault();
                next();
                break;
            case "ArrowLeft":
            case "ArrowUp":
            case "PageUp":
                event.preventDefault();
                previous();
                break;
            case "Home":
                event.preventDefault();
                goTo(0);
                break;
            case "End":
                event.preventDefault();
                goTo(count - 1);
                break;
            case " ":
                if (tag === "A" || tag === "BUTTON") {
                    return;
                }
                event.preventDefault();
                next();
                break;
            case "f":
            case "F":
                event.preventDefault();
                toggleFullscreen();
                break;
            case "Escape":
                if (document.fullscreenElement || isFullscreen) {
                    event.preventDefault();

                    if (document.fullscreenElement) {
                        document.exitFullscreen().catch(() => {});
                    }

                    isFullscreen = false;
                    return;
                }

                event.preventDefault();
                window.location.assign(returnUrl);
                break;
        }
    }

    function onPointerDown(event) {
        if (isFullscreen) {
            showControls();
        }

        if (event.pointerType === "mouse") {
            return;
        }

        pointerStart = { x: event.clientX, y: event.clientY };
    }

    function onPointerMove(event) {
        if (!isFullscreen) {
            return;
        }

        if (event.pointerType !== "mouse" && event.pointerType !== "pen") {
            return;
        }

        const topRect = topBar?.getBoundingClientRect();
        const bottomRect = bottomBar?.getBoundingClientRect();
        const overTopBar = topRect && event.clientY <= topRect.bottom;
        const overBottomBar = bottomRect && event.clientY >= bottomRect.top;

        if (overTopBar || overBottomBar) {
            keepControlsVisible();
        } else {
            showControls();
        }
    }

    function onPointerUp(event) {
        if (!pointerStart) {
            return;
        }

        const deltaX = event.clientX - pointerStart.x;
        const deltaY = event.clientY - pointerStart.y;
        pointerStart = null;

        if (Math.abs(deltaX) < 60 || Math.abs(deltaX) <= Math.abs(deltaY)) {
            return;
        }

        if (deltaX < 0) {
            next();
        } else {
            previous();
        }
    }
</script>

<svelte:window onkeydown={onKeydown} />

<main
    class="slides-deck"
    class:is-fullscreen={isFullscreen}
    class:controls-hidden={isFullscreen && !controlsVisible}
    bind:this={deck}
    tabindex="-1"
    {lang}
    aria-label={m.slides_region_label({ title })}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onfocusin={onFocusIn}
    onfocusout={onFocusOut}
>
    <header
        class="slides-topbar"
        bind:this={topBar}
    >
        <p class="slides-title">{title}</p>
        <div class="slides-actions">
            {#if fullscreenSupported}
                <button
                    type="button"
                    class="slides-fullscreen"
                    onclick={toggleFullscreen}
                    aria-pressed={isFullscreen}
                    aria-label={isFullscreen ? m.slides_exit_fullscreen() : m.slides_enter_fullscreen()}
                >
                    <svg
                        class="slides-fullscreen-icon"
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                    >
                        {#if isFullscreen}
                            <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
                        {:else}
                            <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
                        {/if}
                    </svg>
                    <span class="slides-fullscreen-label">
                        {isFullscreen ? m.slides_exit_fullscreen() : m.slides_enter_fullscreen()}
                    </span>
                </button>
            {/if}
            <a
                class="slides-close"
                href={returnUrl}
                aria-label={m.slides_close()}
            >
                <span aria-hidden="true">×</span>
                <span class="slides-close-label">{m.slides_close()}</span>
            </a>
        </div>
    </header>

    <div
        class="slides-content"
        bind:this={contentViewport}
    >
        <div
            class="slides-stage"
            style={`--slide-scale: ${scale}; --slide-width: ${SLIDE_WIDTH}px; --slide-height: ${SLIDE_HEIGHT}px;`}
        >
            {#key index}
                <article
                    class="slides-slide"
                    class:is-centered={current.centered}
                    role="group"
                    aria-roledescription="slide"
                    aria-label={m.slides_position({ position: index + 1, total: count })}
                    aria-live="polite"
                    aria-atomic="true"
                    in:fly={{ x: direction * 48, duration: transitionDuration }}
                    out:fly={{ x: direction * -48, duration: transitionDuration }}
                >
                    <!-- The HTML comes from renderMarkdown, where raw HTML is escaped. -->
                    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
                    {@html current.html}
                </article>
            {/key}
        </div>
    </div>

    <footer
        class="slides-bottombar"
        bind:this={bottomBar}
    >
        <button
            type="button"
            class="slides-nav"
            onclick={previous}
            disabled={index === 0}
            aria-label={m.slides_previous()}
        >
            <span aria-hidden="true">‹</span>
        </button>
        <p
            class="slides-counter"
            aria-hidden="true"
        >
            {index + 1} / {count}
        </p>
        <button
            type="button"
            class="slides-nav"
            onclick={next}
            disabled={index === count - 1}
            aria-label={m.slides_next()}
        >
            <span aria-hidden="true">›</span>
        </button>
    </footer>

    <div
        class="slides-progress"
        role="progressbar"
        aria-valuemin="1"
        aria-valuemax={count}
        aria-valuenow={index + 1}
        aria-label={m.slides_position({ position: index + 1, total: count })}
    >
        <span style:width={`${((index + 1) / count) * 100}%`}></span>
    </div>
</main>

<style>
    .slides-deck {
        position: fixed;
        inset: 0;
        display: grid;
        grid-template-rows: auto minmax(0, 1fr) auto 3px;
        background: #fff;
        color: #1f2937;
    }

    .slides-deck:focus {
        outline: none;
    }

    .slides-deck.is-fullscreen {
        grid-template-rows: minmax(0, 1fr);
    }

    .slides-deck.is-fullscreen .slides-content {
        grid-row: 1;
    }

    .slides-deck.is-fullscreen .slides-topbar {
        position: absolute;
        top: 0;
        right: 0;
        left: 0;
        z-index: 2;
    }

    .slides-deck.is-fullscreen .slides-bottombar {
        position: absolute;
        right: 0;
        bottom: 3px;
        left: 0;
        z-index: 2;
    }

    .slides-deck.is-fullscreen .slides-progress {
        position: absolute;
        right: 0;
        bottom: 0;
        left: 0;
        z-index: 3;
    }

    .slides-topbar,
    .slides-bottombar,
    .slides-progress {
        transition: opacity 180ms ease;
    }

    .slides-deck.controls-hidden .slides-topbar,
    .slides-deck.controls-hidden .slides-bottombar,
    .slides-deck.controls-hidden .slides-progress {
        opacity: 0;
        pointer-events: none;
    }

    .slides-topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        padding: 0.75rem 1.25rem;
        border-bottom: 1px solid #e5e7eb;
        background: #fff;
    }

    .slides-title {
        min-width: 0;
        margin: 0;
        overflow: hidden;
        font-size: 0.875rem;
        font-weight: 600;
        color: #111827;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .slides-actions {
        display: flex;
        flex: 0 0 auto;
        align-items: center;
        gap: 0.15rem;
    }

    .slides-fullscreen {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        padding: 0.35rem 0.55rem;
        border: 0;
        border-radius: 3px;
        background: transparent;
        color: #4b5563;
        font: inherit;
        font-size: 0.8125rem;
        cursor: pointer;
    }

    .slides-fullscreen:hover {
        background: #f3f4f6;
    }

    .slides-fullscreen:focus-visible {
        outline: 2px solid #2563eb;
        outline-offset: 2px;
    }

    .slides-fullscreen[aria-pressed="true"] {
        background: #f3f4f6;
        color: #111827;
    }

    .slides-fullscreen-icon {
        width: 1rem;
        height: 1rem;
        flex: 0 0 auto;
    }

    .slides-close {
        display: inline-flex;
        flex: 0 0 auto;
        align-items: center;
        gap: 0.35rem;
        padding: 0.35rem 0.55rem;
        border-radius: 3px;
        color: #4b5563;
        font-size: 0.8125rem;
        text-decoration: none;
    }

    .slides-close:hover {
        background: #f3f4f6;
    }

    .slides-close:focus-visible {
        outline: 2px solid #2563eb;
        outline-offset: 2px;
    }

    .slides-close > span[aria-hidden="true"] {
        font-size: 1.2rem;
        line-height: 1;
    }

    .slides-content {
        position: relative;
        min-height: 0;
        overflow: hidden;
        touch-action: pan-y;
        background: #f9fafb;
    }

    .slides-stage {
        position: absolute;
        top: 50%;
        left: 50%;
        display: grid;
        grid-template: minmax(0, 1fr) / minmax(0, 1fr);
        width: var(--slide-width, 1280px);
        height: var(--slide-height, 720px);
        overflow: hidden;
        background: #fff;
        transform: translate(-50%, -50%) scale(var(--slide-scale, 1));
        transform-origin: center center;
        will-change: transform;
    }

    .slides-slide {
        position: relative;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        justify-content: flex-start;
        grid-area: 1 / 1;
        width: 100%;
        height: 100%;
        min-width: 0;
        min-height: 0;
        margin: 0;
        padding: 64px 80px;
        overflow: hidden;
        overflow-wrap: break-word;
        font-size: 24px;
        line-height: 1.6;
        isolation: isolate;
    }

    .slides-slide.is-centered {
        justify-content: center;
    }

    .slides-slide :global(> :not(.slide-media)) {
        flex: 0 0 auto;
    }

    .slides-slide :global(> *:not(.slide-media-cover):not(.slide-media-contain)) {
        position: relative;
        z-index: 1;
    }

    .slides-slide :global(> :first-child) {
        margin-top: 0;
    }

    .slides-slide :global(> :last-child) {
        margin-bottom: 0;
    }

    .slides-slide :global(h1) {
        margin: 0 0 0.7em;
        font-size: 1.8333em;
        font-weight: 700;
        line-height: 1.2;
    }

    .slides-slide :global(h2) {
        margin: 0 0 0.7em;
        font-size: 1.5em;
        font-weight: 700;
        line-height: 1.25;
    }

    .slides-slide :global(h3) {
        margin: 0 0 0.6em;
        font-size: 1.1667em;
        font-weight: 700;
        line-height: 1.3;
    }

    .slides-slide :global(p) {
        margin: 0 0 1em;
    }

    .slides-slide :global(.slide-media) {
        display: flex;
        flex: 1 1 0;
        align-items: center;
        justify-content: center;
        gap: 1rem;
        min-height: 0;
        margin: 0;
    }

    .slides-slide :global(.slide-media + *) {
        margin-top: 0.75em;
    }

    .slides-slide :global(.slide-media img) {
        flex: 0 1 auto;
        min-width: 0;
        min-height: 0;
        max-width: 100%;
        max-height: 100%;
        width: auto;
        height: auto;
        margin: 0;
        object-fit: contain;
    }

    .slides-slide :global(ul),
    .slides-slide :global(ol) {
        margin: 0 0 1em;
        padding-left: 1.5em;
    }

    .slides-slide :global(ul:not([class])) {
        list-style-type: disc;
    }

    .slides-slide :global(ol:not([class])) {
        list-style-type: decimal;
    }

    .slides-slide :global(li) {
        margin: 0.3em 0;
    }

    .slides-slide :global(a) {
        color: #2563eb;
        text-decoration: none;
    }

    .slides-slide :global(a:hover) {
        text-decoration: underline;
    }

    .slides-slide :global(blockquote) {
        margin: 1em 0;
        padding-left: 1em;
        border-left: 3px solid #e5e7eb;
        color: #4b5563;
    }

    .slides-slide :global(hr) {
        margin: 1.5em 0;
        border: 0;
        border-top: 1px solid #e5e7eb;
    }

    .slides-slide :global(pre) {
        overflow-x: auto;
        margin: 0 0 1em;
        padding: 0.9em 1em;
        border-radius: 4px;
        background: #f3f4f6;
        font-size: 0.8em;
    }

    .slides-slide :global(code) {
        font-size: 0.9em;
    }

    .slides-slide :global(.table-wrap) {
        margin: 0 0 1em;
        overflow-x: auto;
    }

    .slides-slide :global(table) {
        width: 100%;
        border-collapse: collapse;
        font-size: 0.8em;
        line-height: 1.5;
    }

    .slides-slide :global(th),
    .slides-slide :global(td) {
        padding: 0.4em 0.7em;
        border-bottom: 1px solid #e5e7eb;
        text-align: left;
        vertical-align: top;
    }

    .slides-slide :global(th) {
        background: #f9fafb;
        font-weight: 600;
    }

    .slides-slide :global(img) {
        display: block;
        box-sizing: border-box;
        max-width: 100%;
        max-height: 320px;
        width: auto;
        height: auto;
        margin: 0 auto;
        object-fit: contain;
    }

    .slides-slide :global(img.slide-image-frame) {
        padding: 0.25rem;
        border: 1px solid #d1d5db;
        border-radius: 4px;
        background: #fff;
        box-shadow: 0 2px 8px rgb(15 23 42 / 12%);
    }

    .slides-slide :global(.slide-media img.slide-image-stretch) {
        flex: 1 1 0;
        width: 100%;
        height: 100%;
    }

    .slides-slide :global(.slide-media-cover),
    .slides-slide :global(.slide-media-contain) {
        position: absolute;
        inset: 0;
        z-index: 0;
        display: block;
        flex: none;
        margin: 0;
    }

    .slides-slide :global(.slide-media-cover img),
    .slides-slide :global(.slide-media-contain img) {
        width: 100%;
        height: 100%;
        max-width: none;
        max-height: none;
        margin: 0;
        object-fit: cover;
    }

    .slides-slide :global(.slide-media-contain img) {
        object-fit: contain;
    }

    .slides-slide :global(.anchor-link) {
        display: none;
    }

    .slides-slide :global(.footnotes) {
        margin-top: 1.5em;
        font-size: 0.8em;
    }

    .slides-bottombar {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 1rem;
        padding: 0.75rem 1.25rem;
        border-top: 1px solid #e5e7eb;
        background: #fff;
    }

    .slides-nav {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 2.25rem;
        height: 2.25rem;
        border: 1px solid #d1d5db;
        border-radius: 4px;
        background: #fff;
        color: #4b5563;
        font-size: 1.25rem;
        line-height: 1;
        cursor: pointer;
    }

    .slides-nav:hover:not(:disabled) {
        background: #f9fafb;
    }

    .slides-nav:disabled {
        opacity: 0.35;
        cursor: default;
    }

    .slides-nav:focus-visible {
        outline: 2px solid #2563eb;
        outline-offset: 2px;
    }

    .slides-counter {
        min-width: 4rem;
        margin: 0;
        color: #6b7280;
        font-size: 0.8125rem;
        font-variant-numeric: tabular-nums;
        text-align: center;
    }

    .slides-progress {
        height: 3px;
        background: #e5e7eb;
    }

    .slides-progress > span {
        display: block;
        height: 100%;
        background: #2563eb;
        transition: width 180ms ease;
    }

    @media (prefers-reduced-motion: reduce) {
        .slides-topbar,
        .slides-bottombar,
        .slides-progress,
        .slides-progress > span {
            transition: none;
        }
    }

    @media (max-width: 640px) {
        .slides-close-label,
        .slides-fullscreen-label {
            display: none;
        }

        .slides-slide {
            padding: 1.5rem 1.25rem;
        }
    }
</style>
