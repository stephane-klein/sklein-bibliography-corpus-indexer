<script>
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";

    let { title, deciles, metricLabel, totalText, unit, showRows = false } = $props();

    const locale = $derived(getLocale());
    const integerFormatter = $derived(new Intl.NumberFormat(locale));
    const accounts = $derived(deciles?.accounts ?? 0);
    const groups = $derived(deciles?.groups ?? []);
    const eligible = $derived(accounts >= 50 && groups.length > 0);
    const topGroup = $derived(groups[0]);
    const topShare = $derived(
        eligible && deciles.totalActions > 0 ? Math.round((topGroup.actions / deciles.totalActions) * 100) : 0,
    );
    const shares = $derived(
        groups.map((group) =>
            deciles.totalActions > 0 ? Math.round((group.actions / deciles.totalActions) * 100) : 0,
        ),
    );
    const maxShare = $derived(Math.max(1, ...shares));
    const groupSizes = $derived(groups.map((group) => group.accounts));
    const minAccounts = $derived(groupSizes.length > 0 ? Math.min(...groupSizes) : 0);
    const maxAccounts = $derived(groupSizes.length > 0 ? Math.max(...groupSizes) : 0);

    function formatNumber(value) {
        return integerFormatter.format(Number(value) || 0);
    }

    function metaText() {
        if (minAccounts === maxAccounts) {
            return m.stats_deciles_meta_single({
                accounts: formatNumber(accounts),
                total: totalText,
                count: formatNumber(minAccounts),
            });
        }

        return m.stats_deciles_meta({
            accounts: formatNumber(accounts),
            total: totalText,
            min: formatNumber(minAccounts),
            max: formatNumber(maxAccounts),
        });
    }
</script>

<section class="decile-card">
    <div class="decile-head">
        <div>
            <h3 class="decile-title">{title}</h3>
            <p class="decile-subtitle">{m.stats_deciles_subtitle()}</p>
        </div>
        <span class="decile-threshold">{m.stats_deciles_threshold()}</span>
    </div>

    {#if !eligible}
        <p class="decile-insufficient">{m.stats_deciles_insufficient({ count: formatNumber(accounts) })}</p>
    {:else}
        <p class="decile-meta">{metaText()}</p>
        <p class="decile-headline">
            {m.stats_deciles_headline({
                accounts: formatNumber(topGroup.accounts),
                total: formatNumber(accounts),
                percent: topShare,
                metric: metricLabel,
            })}
        </p>
        <div class="decile-bars">
            {#each groups as group, index (group.rank)}
                <div
                    class:top={index === 0}
                    class="decile-bar"
                >
                    <span class="decile-value">{shares[index]} %</span>
                    <div
                        class="decile-column"
                        style={`height: ${Math.max(4, Math.round((shares[index] / maxShare) * 100))}%`}
                    ></div>
                </div>
            {/each}
        </div>
        <div class="decile-axis">
            {#each groups as group (group.rank)}
                <span>D{group.rank}</span>
            {/each}
        </div>
        {#if showRows}
            <div class="decile-rows">
                {#each groups as group, index (group.rank)}
                    <div class="decile-row">
                        <span class="decile-rank">D{group.rank}</span>
                        <span class="decile-accounts">
                            {m.stats_deciles_accounts({ count: formatNumber(group.accounts) })}
                        </span>
                        <span class="decile-actions">
                            {formatNumber(group.actions)}
                            {unit}
                        </span>
                        <span class="decile-share">{shares[index]} %</span>
                    </div>
                {/each}
            </div>
        {/if}
    {/if}
</section>

<style>
    .decile-card {
        display: flex;
        flex-direction: column;
        gap: 5px;
        min-width: 0;
        padding: 9px 11px;
        border: 1px solid #e5e7eb;
        border-radius: 2px;
        background: #ffffff;
    }

    .decile-head {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        justify-content: space-between;
        gap: 4px 10px;
    }

    .decile-title {
        margin: 0;
        font-size: 12px;
        font-weight: 700;
    }

    .decile-subtitle {
        margin: 1px 0 0;
        color: #6b7280;
        font-size: 10.5px;
    }

    .decile-threshold {
        padding: 1px 6px;
        border: 1px solid #e5e7eb;
        border-radius: 999px;
        color: #6b7280;
        font-size: 8.5px;
        font-weight: 600;
        white-space: nowrap;
    }

    .decile-insufficient {
        margin: 4px 0 0;
        padding: 10px;
        border: 1px dashed #fde68a;
        border-radius: 2px;
        background: #ffffff;
        color: #92400e;
        font-size: 10.5px;
        line-height: 1.45;
    }

    .decile-meta {
        margin: 0;
        color: #6b7280;
        font-size: 10px;
    }

    .decile-headline {
        margin: 0;
        color: #1f2937;
        font-size: 11px;
        font-weight: 600;
    }

    .decile-bars {
        display: flex;
        align-items: flex-end;
        gap: 4px;
        height: 88px;
        margin-top: 2px;
        padding-top: 12px;
        border-bottom: 1px solid #e5e7eb;
    }

    .decile-bar {
        display: flex;
        flex: 1;
        flex-direction: column;
        align-items: center;
        justify-content: flex-end;
        gap: 2px;
        min-width: 10px;
        height: 100%;
    }

    .decile-value {
        color: #4b5563;
        font-size: 8px;
        font-variant-numeric: tabular-nums;
    }

    .decile-column {
        width: 100%;
        min-height: 2px;
        border-radius: 2px 2px 0 0;
        background: var(--accent, #1d4ed8);
        opacity: 0.75;
    }

    .decile-bar.top .decile-column {
        opacity: 1;
    }

    .decile-axis {
        display: flex;
        gap: 4px;
        margin-top: 1px;
        color: #6b7280;
        font-size: 8px;
    }

    .decile-axis span {
        flex: 1;
        text-align: center;
    }

    .decile-rows {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 1px 14px;
        margin-top: 3px;
        color: #374151;
        font-size: 9.5px;
    }

    .decile-row {
        display: flex;
        gap: 6px;
        justify-content: space-between;
        padding: 2px 0;
        border-bottom: 1px solid #f3f4f6;
        font-variant-numeric: tabular-nums;
    }

    .decile-rank {
        color: var(--accent, #1d4ed8);
        font-weight: 700;
    }

    .decile-accounts {
        flex: 1;
        color: #6b7280;
    }

    .decile-share {
        color: #374151;
    }

    @media (max-width: 680px) {
        .decile-rows {
            grid-template-columns: 1fr;
        }
    }
</style>
