<script>
    let { anchorId, number, tone = "blue", title, subtitle = "", summary = "", children } = $props();
</script>

<section
    id={anchorId}
    class={`stats-section tone-${tone}`}
>
    <div class="section-head">
        <span class="section-number">{number}</span>
        <div class="min-w-0 flex-1">
            <h2 class="section-title">{title}</h2>
            {#if subtitle}
                <p class="section-subtitle">{subtitle}</p>
            {/if}
        </div>
        {#if summary}
            <div class="section-summary">{summary}</div>
        {/if}
    </div>
    <div class="mt-3">
        {@render children()}
    </div>
</section>

<style>
    .stats-section {
        margin-top: 20px;
        padding: 14px 16px;
        border: 1px solid var(--tint-line);
        border-radius: 6px;
        background: var(--tint);
        scroll-margin-top: 1rem;
    }

    .section-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 10px;
    }

    .section-number {
        display: flex;
        flex: none;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        border-radius: 4px;
        background: var(--accent);
        color: #ffffff;
        font-size: 11px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
    }

    .section-title {
        margin: 0;
        font-size: 15px;
        font-weight: 700;
        line-height: 1.25;
    }

    .section-subtitle {
        margin: 1px 0 0;
        font-size: 11.5px;
        color: #4b5563;
    }

    .section-summary {
        margin-left: auto;
        color: var(--accent);
        font-size: 11.5px;
        font-weight: 600;
        text-align: right;
    }

    @media (max-width: 640px) {
        .section-summary {
            width: 100%;
            margin-left: 0;
            padding-left: 38px;
            text-align: left;
        }
    }

    .tone-blue {
        --accent: #1d4ed8;
        --tint: #eff6ff;
        --tint-line: #bfdbfe;
    }

    .tone-teal {
        --accent: #0f766e;
        --tint: #f0fdfa;
        --tint-line: #99f6e4;
    }

    .tone-violet {
        --accent: #6d28d9;
        --tint: #f5f3ff;
        --tint-line: #ddd6fe;
    }

    .tone-amber {
        --accent: #b45309;
        --tint: #fffbeb;
        --tint-line: #fde68a;
    }
</style>
