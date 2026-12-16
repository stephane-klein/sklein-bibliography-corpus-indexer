<script>
    import { BarChart } from "layerchart";
    import { getLocale } from "#lib/paraglide/runtime.js";
    import { m } from "#lib/paraglide/messages.js";
    import { formatActivityDateOnly, formatActivityShortDate } from "#lib/shared/activity-format.js";
    import { integerScale } from "../../../_components/chart-scale.js";

    let { days } = $props();

    const locale = $derived(getLocale());
    const scale = $derived(integerScale(Math.max(0, ...days.map((day) => day.count))));
</script>

<div class="h-[200px] w-full">
    <BarChart
        data={days}
        x="day"
        y="count"
        height={200}
        bandPadding={0.28}
        yDomain={[0, scale.top]}
        yPadding={[16, 16]}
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
                tickSpacing: days.length > 14 ? 80 : 110,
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
                item: { label: m.admin_activity_tooltip_invitation_emails(), format: "integer" },
            },
        }}
    />
</div>
