<script>
    import { AnnotationLine, Bars, Chart, Line, Tooltip } from "layerchart";
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatActivityDateOnly, formatActivityShortDate } from "#lib/shared/activity-format.js";
    import { integerScale } from "../../_components/chart-scale.js";

    let { points, series, height = 200, ariaLabel, launchDate = null } = $props();

    const locale = $derived(getLocale());
    const chartData = $derived(
        points.map((point) => ({
            ...point,
            total: series.reduce((sum, item) => sum + (Number(point[item.key]) || 0), 0),
        })),
    );
    const scale = $derived(integerScale(Math.max(0, ...chartData.map((point) => point.total))));
    const lastSeriesKey = $derived(series.at(-1)?.key);
    const dayDomain = $derived(chartData.map((point) => point.day));
    const pointByDay = $derived(new Map(chartData.map((point) => [point.day, point])));
    const launchInPeriod = $derived(Boolean(launchDate && dayDomain.includes(launchDate)));
    const xTicks = $derived.by(() => {
        if (chartData.length <= 6) return dayDomain;

        const step = Math.ceil(chartData.length / 6);
        const indices = Array.from(
            { length: Math.floor((chartData.length - 1) / step) + 1 },
            (_, index) => index * step,
        );
        const withLast = indices.includes(chartData.length - 1) ? indices : [...indices, chartData.length - 1];

        return withLast.map((index) => dayDomain[index]);
    });
</script>

{#snippet launchLine({ props })}
    <Line
        {...props}
        y1={Math.max(props.y1, props.y2)}
        y2={Math.min(props.y1, props.y2) - 12}
    />
{/snippet}

<div
    class="w-full"
    style={`height: ${height}px`}
    role="img"
    aria-label={ariaLabel}
>
    <Chart
        data={chartData}
        x="day"
        y="total"
        {series}
        seriesLayout="stack"
        xDomain={dayDomain}
        yDomain={[0, scale.top]}
        yNice={false}
        bandPadding={0.28}
        {height}
        grid={false}
        rule={false}
        highlight={false}
        labels={{
            seriesKey: lastSeriesKey,
            placement: "outside",
            fill: "#6b7280",
            value: (day) => day.total,
            format: (value) => (Number(value) > 0 ? String(value) : ""),
        }}
        props={{
            xAxis: {
                ticks: xTicks,
                format: (value) => formatActivityShortDate(value, locale),
                tickOcclusion: true,
                tickMarks: false,
                tickLabelProps: { fill: "#6b7280", fontSize: 10 },
                rule: { stroke: "#e5e7eb" },
            },
            yAxis: {
                ticks: scale.ticks,
                format: (value) => String(value),
                tickMarks: false,
                tickLabelProps: { fill: "#6b7280", fontSize: 10, textAnchor: "end" },
                rule: false,
                grid: { stroke: "#f3f4f6" },
            },
        }}
    >
        {#snippet marks()}
            {#each series as item (item.key)}
                <Bars
                    seriesKey={item.key}
                    radius={2}
                    strokeWidth={0}
                />
            {/each}
            {#if launchInPeriod}
                <AnnotationLine
                    x={launchDate}
                    label={m.stats_launch_milestone_short()}
                    labelPlacement="top-right"
                    labelXOffset={6}
                    labelYOffset={-10}
                    line={launchLine}
                    props={{
                        line: {
                            stroke: "#b45309",
                            strokeWidth: 3.5,
                            strokeDasharray: "6 4",
                        },
                        label: {
                            fill: "#b45309",
                            fontSize: 10,
                            fontWeight: 600,
                            stroke: "#ffffff",
                            strokeWidth: 2,
                            style: "paint-order: stroke",
                        },
                    }}
                />
            {/if}
        {/snippet}

        {#snippet tooltip()}
            <Tooltip.Root>
                {#snippet children({ data })}
                    {const point = $derived(pointByDay.get(data.day))}
                    {#if point}
                        <Tooltip.Header>{formatActivityDateOnly(point.day, locale)}</Tooltip.Header>
                        <Tooltip.List>
                            {#each series as item (item.key)}
                                <Tooltip.Item
                                    label={item.label}
                                    value={Number(point[item.key]) || 0}
                                    format="integer"
                                    color={item.color}
                                />
                            {/each}
                        </Tooltip.List>
                    {/if}
                {/snippet}
            </Tooltip.Root>
        {/snippet}
    </Chart>
</div>
