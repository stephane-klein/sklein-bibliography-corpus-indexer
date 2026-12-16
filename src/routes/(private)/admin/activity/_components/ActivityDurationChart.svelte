<script>
    import { BarChart } from "layerchart";
    import { m } from "#lib/paraglide/messages.js";
    import { integerScale } from "../../../_components/chart-scale.js";

    let { distribution, totalVisits } = $props();

    const scale = $derived(integerScale(Math.max(0, ...distribution.map((item) => item.count))));
    const rows = $derived(
        distribution.map((item) => ({
            ...item,
            label: durationLabel(item.key),
        })),
    );
    const labels = $derived(rows.map((row) => row.label));

    function durationLabel(key) {
        const labels = {
            under_2: m.admin_activity_duration_under_2(),
            "2_10": m.admin_activity_duration_2_10(),
            "10_30": m.admin_activity_duration_10_30(),
            "30_60": m.admin_activity_duration_30_60(),
            over_60: m.admin_activity_duration_over_60(),
        };

        return labels[key] ?? key;
    }

    function formatLabel(value) {
        const count = Number(value) || 0;

        if (count === 0) return "";

        const percent = totalVisits > 0 ? Math.round((count / totalVisits) * 100) : 0;

        return `${count} · ${percent} %`;
    }
</script>

<div class="h-[210px] w-full">
    <BarChart
        data={rows}
        orientation="horizontal"
        y="label"
        x="count"
        height={210}
        bandPadding={0.34}
        xDomain={[0, scale.top]}
        xNice={false}
        xPadding={[4, 0]}
        yDomain={labels}
        grid={false}
        rule={false}
        highlight={false}
        labels={{
            placement: "outside",
            fill: "#6b7280",
            format: (value) => formatLabel(value),
        }}
        padding={{ left: (auto) => auto + 8, right: 66, top: 4, bottom: 22 }}
        props={{
            bars: { radius: 2, strokeWidth: 0 },
            xAxis: {
                ticks: scale.ticks,
                format: (value) => String(value),
                tickMarks: false,
                tickLabelProps: { fill: "#6b7280", fontSize: 10 },
                rule: { stroke: "#e5e7eb" },
                grid: { stroke: "#f3f4f6" },
            },
            yAxis: {
                format: (value) => value,
                tickMarks: false,
                tickLabelProps: { fill: "#374151", fontSize: 11 },
                rule: false,
            },
            tooltip: {
                header: { format: (value) => value },
                item: { label: m.activity_visits_title(), format: "integer" },
            },
        }}
    />
</div>
