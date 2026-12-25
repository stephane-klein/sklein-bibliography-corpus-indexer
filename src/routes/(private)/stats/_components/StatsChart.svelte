<script>
    import { AnnotationLine, Area, Bars, Chart, Line, Points, Spline, Tooltip } from "layerchart";
    import { m } from "#lib/paraglide/messages.js";
    import { integerScale } from "../../_components/chart-scale.js";

    let { points, hasInvitations = false, height = 220, ariaLabel, launchDate = null } = $props();

    const hasActive = (point) => point.activeUsers !== null && point.activeUsers !== undefined;

    const maxValue = $derived(
        Math.max(
            1,
            ...points.map((point) =>
                Math.max(
                    point.newUsers ?? 0,
                    hasInvitations ? (point.invitationsSent ?? 0) : 0,
                    point.activeUsers ?? 0,
                ),
            ),
        ),
    );
    const scale = $derived(integerScale(maxValue));
    const dayDomain = $derived(points.map((point) => point.day));
    const pointByDay = $derived(new Map(points.map((point) => [point.day, point])));
    const activePoints = $derived(points.filter(hasActive));
    const launchInPeriod = $derived(Boolean(launchDate && dayDomain.includes(launchDate)));
    const xTicks = $derived.by(() => {
        if (points.length <= 6) return dayDomain;

        const step = Math.ceil(points.length / 6);
        const indices = Array.from({ length: Math.floor((points.length - 1) / step) + 1 }, (_, index) => index * step);
        const withLast = indices.includes(points.length - 1) ? indices : [...indices, points.length - 1];

        return withLast.map((index) => points[index].day);
    });
    const barRows = $derived(
        points.flatMap((point) => [
            { day: point.day, series: "newUsers", value: point.newUsers ?? 0 },
            ...(hasInvitations ? [{ day: point.day, series: "invitations", value: point.invitationsSent ?? 0 }] : []),
        ]),
    );
    const barSeries = ["newUsers", "invitations"];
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
        data={barRows}
        x="day"
        y="value"
        xDomain={dayDomain}
        x1={hasInvitations ? "series" : undefined}
        x1Domain={hasInvitations ? barSeries : undefined}
        seriesLayout={hasInvitations ? "group" : undefined}
        groupPadding={hasInvitations ? 0.08 : undefined}
        bandPadding={0.28}
        yDomain={[0, scale.top]}
        yNice={false}
        c={hasInvitations ? "series" : undefined}
        cDomain={hasInvitations ? barSeries : undefined}
        cRange={["#93c5fd", "#15803d"]}
        {height}
        grid={false}
        rule={false}
        highlight={false}
        tooltipContext={{ mode: "band" }}
        props={{
            xAxis: {
                ticks: xTicks,
                format: (value) => pointByDay.get(value)?.label ?? value,
                tickOcclusion: { priority: "start-end" },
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
            <Area
                data={points}
                x="day"
                y1="activeUsers"
                defined={hasActive}
                fill="#eff6ff"
            />
            <Bars
                radius={2}
                strokeWidth={0}
                fill={hasInvitations ? undefined : "#93c5fd"}
            />
            <Spline
                data={points}
                x="day"
                y="activeUsers"
                defined={hasActive}
                stroke="#1d4ed8"
                strokeWidth={2}
            />
            <Points
                data={activePoints}
                x="day"
                y="activeUsers"
                r={points.length > 20 ? 2.8 : 3.5}
                fill="#1d4ed8"
                stroke="#ffffff"
                strokeWidth={1.5}
            />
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
                        <Tooltip.Header>{point.headerLabel}</Tooltip.Header>
                        <Tooltip.List>
                            <Tooltip.Item
                                label={m.stats_series_new_users()}
                                value={point.newUsers}
                                format="integer"
                                color="#93c5fd"
                            />
                            {#if hasInvitations}
                                <Tooltip.Item
                                    label={m.stats_series_invitations()}
                                    value={point.invitationsSent}
                                    format="integer"
                                    color="#15803d"
                                />
                            {/if}
                            {#if hasActive(point)}
                                <Tooltip.Item
                                    label={m.stats_series_active()}
                                    value={point.activeUsers}
                                    format="integer"
                                    color="#1d4ed8"
                                />
                            {/if}
                        </Tooltip.List>
                    {/if}
                {/snippet}
            </Tooltip.Root>
        {/snippet}
    </Chart>
</div>
