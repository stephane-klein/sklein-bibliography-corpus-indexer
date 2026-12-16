<script>
    import { BarChart } from "layerchart";
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { formatActivityDateOnly, formatActivityShortDate } from "#lib/shared/activity-format.js";
    import { integerScale } from "../../_components/chart-scale.js";

    let { points, series, height = 200, ariaLabel } = $props();

    const locale = $derived(getLocale());
    const chartData = $derived(
        points.map((point) => ({
            ...point,
            total: series.reduce((sum, item) => sum + (Number(point[item.key]) || 0), 0),
        })),
    );
    const scale = $derived(integerScale(Math.max(0, ...chartData.map((point) => point.total))));
    const lastSeriesKey = $derived(series.at(-1)?.key);
</script>

<div
    class="w-full"
    style={`height: ${height}px`}
    role="img"
    aria-label={ariaLabel}
>
    <BarChart
        data={chartData}
        x="day"
        {series}
        seriesLayout="stack"
        {height}
        bandPadding={0.28}
        yDomain={[0, scale.top]}
        yPadding={[16, 16]}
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
            bars: { radius: 2, strokeWidth: 0 },
            xAxis: {
                format: (value) => formatActivityShortDate(value, locale),
                tickSpacing: chartData.length > 14 ? 80 : 110,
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
            tooltip: {
                header: { format: (value) => formatActivityDateOnly(value, locale) },
                item: { format: "integer" },
            },
        }}
    />
</div>
