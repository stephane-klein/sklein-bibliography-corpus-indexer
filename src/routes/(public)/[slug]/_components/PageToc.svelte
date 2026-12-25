<script>
    import { tick } from "svelte";
    import { m } from "#lib/paraglide/messages.js";

    let { title = "", contentKey, rootSelector = ".page-body" } = $props();

    const DOT_SIZE = 6;
    const ZONE_GAP = 4;
    const TOP_GAP = 16;
    const ACTIVE_EPS = 8;
    const VIEWPORT_GAP = 16;
    const FOOTER_GAP = 16;
    const HEADING_SELECTOR = "h2[id], h3[id], h4[id]";
    const FOOTER_SELECTOR = ".page-wrap > footer";

    /** @type {Array<{ label: string, id: string, level: number, el: Element }>} */
    let items = $state([]);
    /** @type {number[]} */
    let positions = $state([]);
    let activeIndex = $state(-1);

    let navEl = $state();
    let railEl = $state();
    let bandEl = $state();

    /** @type {Element | null} */
    let shell = null;
    let artTopDoc = 0;
    let artHeight = 0;
    let railHeight = 0;
    let navHeight = -1;
    let framePending = false;

    /**
     * @param {number} value
     * @param {number} min
     * @param {number} max
     */
    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }

    function scheduleFrame() {
        if (framePending) return;
        framePending = true;
        requestAnimationFrame(() => {
            framePending = false;
            updateFrame();
        });
    }

    function availableHeight() {
        if (!navEl) return 0;

        const top = navEl.getBoundingClientRect().top;
        const footer = document.querySelector(FOOTER_SELECTOR);
        const footerTop = footer ? footer.getBoundingClientRect().top : window.innerHeight;
        const bottom = Math.min(window.innerHeight - VIEWPORT_GAP, footerTop - FOOTER_GAP);

        return Math.max(0, bottom - top);
    }

    function applyHeight() {
        if (!navEl) return false;

        const next = availableHeight();
        if (Math.abs(next - navHeight) < 0.5) return false;

        navHeight = next;
        navEl.style.height = `${next}px`;
        navEl.classList.toggle("is-collapsed", next <= 0);

        return true;
    }

    function updateFrame() {
        if (!shell || !navEl || !railEl || !bandEl || items.length === 0) return;

        if (applyHeight()) updatePositions();
        if (railHeight <= 0) {
            bandEl.style.opacity = "0";
            return;
        }

        const scrollY = window.scrollY;
        const vpTop = scrollY + railEl.getBoundingClientRect().top;
        const vpBottom = scrollY + window.innerHeight;

        const start = clamp(vpTop - artTopDoc, 0, artHeight);
        const end = clamp(vpBottom - artTopDoc, 0, artHeight);

        if (end > start) {
            bandEl.style.opacity = "1";
            bandEl.style.top = `${(start / artHeight) * railHeight}px`;
            bandEl.style.height = `${Math.max(((end - start) / artHeight) * railHeight, 2)}px`;
        } else {
            bandEl.style.opacity = "0";
        }

        const threshold = TOP_GAP + ACTIVE_EPS;
        let act = -1;

        items.forEach((item, index) => {
            if (item.el.getBoundingClientRect().top <= threshold) act = index;
        });

        const last = items.length - 1;
        if (act < last) {
            const lastTop = items[last].el.getBoundingClientRect().top;
            const nearBottom = window.scrollY >= document.documentElement.scrollHeight - window.innerHeight - 40;

            if (nearBottom && lastTop > threshold && lastTop <= window.innerHeight - 100) {
                act = last;
            }
        }

        if (act !== activeIndex) activeIndex = act;
    }

    /**
     * @param {number} [firstHeight]
     */
    function titleFloor(firstHeight) {
        const titleEl = navEl?.querySelector(".page-toc__title");
        const textEl = navEl?.querySelector(".page-toc__text");
        if (!titleEl || !textEl) return 0;

        const navRect = navEl.getBoundingClientRect();
        const titleBottom = titleEl.getBoundingClientRect().bottom - navRect.top;
        const style = getComputedStyle(textEl);
        const fontSize = parseFloat(style.fontSize) || 16;
        const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.3;

        return titleBottom + fontSize + (firstHeight ?? lineHeight) / 2;
    }

    function labelHeights() {
        if (!navEl) return [];
        return [...navEl.querySelectorAll(".page-toc__text")].map((el) => el.getBoundingClientRect().height);
    }

    /**
     * @param {number[]} list
     * @param {number} maxPos
     * @param {number} floor
     * @param {number[]} heights
     */
    function resolveOverlaps(list, maxPos, floor, heights) {
        if (list.length === 0) return list;

        const textEl = navEl?.querySelector(".page-toc__text");
        if (!textEl) return list;

        const style = getComputedStyle(textEl);
        const fontSize = parseFloat(style.fontSize) || 16;
        const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.3;

        const adjusted = [...list];
        if (adjusted[0] < floor) adjusted[0] = floor;

        for (let i = 1; i < adjusted.length; i++) {
            const previousHeight = heights[i - 1] ?? lineHeight;
            const currentHeight = heights[i] ?? lineHeight;
            const minPos = adjusted[i - 1] + previousHeight / 2 + currentHeight / 2 + fontSize;
            if (adjusted[i] < minPos) adjusted[i] = minPos;
        }

        if (adjusted[adjusted.length - 1] > maxPos) {
            const overflow = adjusted[adjusted.length - 1] - maxPos;
            for (let i = 0; i < adjusted.length; i++) {
                adjusted[i] -= overflow;
            }
        }

        return adjusted;
    }

    function updatePositions() {
        if (!shell || !navEl || !railEl) return;

        const shellRect = shell.getBoundingClientRect();
        artTopDoc = shellRect.top + window.scrollY;
        artHeight = shellRect.height;
        navEl.style.width = `${Math.max(0, shellRect.left - ZONE_GAP)}px`;

        railHeight = railEl.getBoundingClientRect().height;
        if (railHeight <= 0) {
            positions = [];
            return;
        }

        const heights = labelHeights();
        const margin = DOT_SIZE / 2 + 1;
        const lastHeight = heights[heights.length - 1] ?? 0;
        const max = Math.max(margin, railHeight - Math.max(margin, lastHeight / 2 + 2));

        positions = resolveOverlaps(
            items.map((item) => {
                const top = item.el.getBoundingClientRect().top + window.scrollY;
                const frac = (top - artTopDoc) / artHeight;
                return clamp(frac * railHeight, margin, max);
            }),
            max,
            titleFloor(heights[0]),
            heights,
        );
    }

    function refresh() {
        if (!shell || !navEl || !railEl) return;

        applyHeight();
        updatePositions();
        updateFrame();
    }

    /**
     * @param {Element} el
     */
    function headingLabel(el) {
        const clone = el.cloneNode(true);
        clone.querySelectorAll(".anchor-link").forEach((anchor) => anchor.remove());
        return clone.textContent.trim();
    }

    /**
     * @param {Element} root
     */
    function collectItems(root) {
        return [...root.querySelectorAll(HEADING_SELECTOR)]
            .map((el) => {
                const label = headingLabel(el);
                if (!label) return null;
                return { label, id: el.id, level: Number(el.tagName.charAt(1)), el };
            })
            .filter((item) => item !== null);
    }

    /** @param {MouseEvent} event */
    function handleTitleClick(event) {
        event.preventDefault();
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        activeIndex = -1;
        history.replaceState(null, "", `${location.pathname}${location.search}`);
        window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
        event.currentTarget?.blur();
    }

    /**
     * @param {MouseEvent} event
     * @param {{ label: string, id: string, level: number, el: Element }} item
     */
    function handleClick(event, item) {
        event.preventDefault();
        const index = items.findIndex((candidate) => candidate.id === item.id);
        if (index !== -1) activeIndex = index;
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        history.replaceState(null, "", `#${item.id}`);
        item.el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
        event.currentTarget?.blur();
    }

    $effect(() => {
        const key = contentKey;
        const selector = rootSelector;
        let cancelled = false;
        /** @type {(() => void) | undefined} */
        let teardown;

        async function setup() {
            if (!key) {
                items = [];
                positions = [];
                activeIndex = -1;
                return;
            }

            const root = document.querySelector(selector);
            if (!root) {
                items = [];
                positions = [];
                activeIndex = -1;
                return;
            }

            const found = collectItems(root);
            items = found;
            activeIndex = -1;

            if (found.length === 0) {
                positions = [];
                return;
            }

            await tick();
            if (cancelled || !navEl || !railEl || !bandEl) return;

            shell = root;
            navHeight = -1;
            refresh();

            const onScroll = () => scheduleFrame();
            window.addEventListener("scroll", onScroll, { passive: true });
            window.addEventListener("resize", refresh);

            const resizeObserver = new ResizeObserver(() => refresh());
            resizeObserver.observe(root);

            if (document.fonts?.ready) {
                document.fonts.ready.then(() => {
                    if (!cancelled) refresh();
                });
            }

            teardown = () => {
                window.removeEventListener("scroll", onScroll);
                window.removeEventListener("resize", refresh);
                resizeObserver.disconnect();
            };
        }

        setup();

        return () => {
            cancelled = true;
            teardown?.();
        };
    });
</script>

{#if items.length > 0}
    <nav
        class="page-toc"
        aria-label={m.page_toc_label()}
        bind:this={navEl}
    >
        <div
            class="page-toc__rail"
            bind:this={railEl}
        >
            <div
                class="page-toc__band"
                bind:this={bandEl}
            ></div>
        </div>
        <div
            class="page-toc__dots"
            aria-hidden="true"
        >
            {#each items as item, index (item.id)}
                <span
                    class={["page-toc__dot", { "is-active": index === activeIndex }]}
                    style:top={`${positions[index] ?? 0}px`}
                ></span>
            {/each}
        </div>
        <div class="page-toc__labels">
            {#if title}
                <button
                    type="button"
                    class="page-toc__title"
                    aria-label={m.page_toc_back_to_top()}
                    onclick={handleTitleClick}
                >
                    {title}
                </button>
            {/if}
            <div class="page-toc__items">
                {#each items as item, index (item.id)}
                    <a
                        class={[
                            "page-toc__item",
                            `page-toc__item--level-${item.level}`,
                            { "is-active": index === activeIndex },
                        ]}
                        style:top={`${positions[index] ?? 0}px`}
                        href="#{item.id}"
                        aria-current={index === activeIndex ? "location" : undefined}
                        onclick={(event) => handleClick(event, item)}
                    >
                        <span class="page-toc__text">{item.label}</span>
                    </a>
                {/each}
            </div>
        </div>
    </nav>
{/if}

<style>
    .page-toc {
        position: fixed;
        top: 3.25rem;
        left: 0;
        height: calc(100vh - 4.25rem);
        height: calc(100dvh - 4.25rem);
        z-index: 10;
        visibility: hidden;
        pointer-events: none;
        font-family: inherit;
    }

    @media (min-width: 64rem) {
        .page-toc {
            visibility: visible;
            pointer-events: auto;
        }
    }

    .page-toc.is-collapsed {
        visibility: hidden;
        pointer-events: none;
    }

    .page-toc__rail {
        position: absolute;
        top: 0;
        bottom: 0;
        left: 15px;
        width: 1px;
        background: #d1d5db;
    }

    .page-toc__band {
        position: absolute;
        top: 0;
        left: -1px;
        width: 2px;
        background: #1f2937;
        opacity: 0;
    }

    .page-toc__dots {
        position: absolute;
        inset: 0;
        pointer-events: none;
    }

    .page-toc__dot {
        position: absolute;
        left: 12px;
        width: 6px;
        height: 6px;
        box-sizing: border-box;
        border-radius: 50%;
        background: #ffffff;
        border: 1px solid #6b7280;
        transform: translateY(-50%);
    }

    .page-toc__dot.is-active {
        background: #1f2937;
        border-color: #1f2937;
    }

    .page-toc__labels {
        position: absolute;
        inset: 0;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.2s ease;
    }

    .page-toc:hover .page-toc__labels,
    .page-toc:focus-within .page-toc__labels {
        opacity: 1;
        pointer-events: auto;
    }

    .page-toc__title {
        position: absolute;
        top: 0;
        left: 30px;
        right: 8px;
        display: block;
        border: 0;
        padding: 0;
        background: none;
        text-align: left;
        cursor: pointer;
        white-space: normal;
        overflow-wrap: break-word;
        font-family: inherit;
        font-size: 0.9375rem;
        font-weight: 700;
        line-height: 1.3;
        color: #1f2937;
    }

    .page-toc__items {
        position: absolute;
        inset: 0;
        pointer-events: none;
    }

    .page-toc__item {
        position: absolute;
        pointer-events: auto;
        left: 30px;
        right: 8px;
        display: block;
        transform: translateY(-50%);
        color: #6b7280;
        text-decoration: none;
        line-height: 1.3;
        padding: 3px 6px 3px 0;
        border-radius: 4px;
        white-space: normal;
        overflow-wrap: break-word;
    }

    .page-toc__item.is-active {
        color: #1f2937;
        font-weight: 700;
    }

    .page-toc__text {
        display: block;
        font-size: 0.875rem;
    }

    .page-toc__title:focus-visible,
    .page-toc__item:focus-visible {
        outline: 2px solid #2563eb;
        outline-offset: 2px;
    }

    @media (prefers-reduced-motion: reduce) {
        .page-toc__labels,
        .page-toc:hover .page-toc__labels,
        .page-toc:focus-within .page-toc__labels {
            transition: none;
        }
    }
</style>
