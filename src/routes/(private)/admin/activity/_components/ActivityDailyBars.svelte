<script>
    import { scaleThreshold } from "d3-scale";
    import { BarChart } from "layerchart";
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatActivityDateOnly, formatActivityShortDate } from "#lib/shared/activity-format.js";
    import { integerScale } from "../../../_components/chart-scale.js";

    let { days, today } = $props();

    const locale = $derived(getLocale());
    const scale = $derived(integerScale(Math.max(0, ...days.map((day) => day.count))));
    const chartData = $derived(
        days.map((day) => ({
            ...day,
            isToday: day.day === today ? 1 : 0,
        })),
    );
</script>

<div class="h-[220px] w-full">
    <BarChart
        data={chartData}
        x="day"
        y="count"
        height={220}
        bandPadding={0.28}
        yDomain={[0, scale.top]}
        yPadding={[16, 16]}
        c="isToday"
        cScale={scaleThreshold()}
        cDomain={[0.5]}
        cRange={["#93c5fd", "#2563eb"]}
        grid={false}
        rule={false}
        highlight={false}
        labels={{
            placement: "outside",
            fill: "#6b7280",
            format: (value) => (Number(value) > 0 ? String(value) : ""),
        }}
        props={{
            bars: { radius: 2, strokeWidth: 0 },
            xAxis: {
                format: (value) => formatActivityShortDate(value, locale),
                tickSpacing: 110,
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
                item: { label: m.admin_activity_tooltip_active_accounts(), format: "integer" },
            },
        }}
    />
</div>
