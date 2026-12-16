<script>
    import { scaleBand, scaleQuantize } from "d3-scale";
    import { Axis, Cell, Chart, Layer } from "layerchart";
    import { m } from "#lib/paraglide/messages.js";

    let { cells } = $props();

    const weekdays = [1, 2, 3, 4, 5, 6, 7];
    const hours = Array.from({ length: 24 }, (_, index) => index);
    const weekdayLabels = $derived([
        m.activity_weekday_mon(),
        m.activity_weekday_tue(),
        m.activity_weekday_wed(),
        m.activity_weekday_thu(),
        m.activity_weekday_fri(),
        m.activity_weekday_sat(),
        m.activity_weekday_sun(),
    ]);
    const usersByCell = $derived(new Map(cells.map((cell) => [`${cell.weekday}:${cell.hour}`, cell.users])));
    const gridData = $derived(
        weekdays.flatMap((weekday) =>
            hours.map((hour) => ({
                weekday,
                hour,
                users: usersByCell.get(`${weekday}:${hour}`) ?? 0,
            })),
        ),
    );
    const maxUsers = $derived(Math.max(1, ...cells.map((cell) => cell.users)));
</script>

<div class="h-[230px] w-full">
    <Chart
        data={gridData}
        x="hour"
        xScale={scaleBand().paddingInner(0.08).paddingOuter(0)}
        y="weekday"
        yScale={scaleBand().paddingInner(0.08).paddingOuter(0)}
        xDomain={hours}
        yDomain={weekdays}
        c="users"
        cScale={scaleQuantize()}
        cDomain={[0, maxUsers]}
        cRange={["#f3f4f6", "#dbeafe", "#93c5fd", "#3b82f6", "#1d4ed8"]}
        padding={{ top: 4, right: 4, bottom: 20, left: 34 }}
        height={230}
        tooltipContext={false}
    >
        <Layer>
            <Axis
                placement="bottom"
                ticks={[0, 6, 12, 18]}
                format={(hour) => m.activity_hour_label({ hour })}
                tickMarks={false}
                tickLabelProps={{ fill: "#6b7280", fontSize: 10 }}
                rule={{ stroke: "#e5e7eb" }}
            />
            <Axis
                placement="left"
                ticks={weekdays}
                format={(weekday) => weekdayLabels[weekday - 1]}
                tickMarks={false}
                tickLabelProps={{ fill: "#6b7280", fontSize: 10 }}
                rule={false}
            />
            <Cell
                x="hour"
                y="weekday"
                fill="users"
                rx={1}
            />
        </Layer>
    </Chart>
</div>
