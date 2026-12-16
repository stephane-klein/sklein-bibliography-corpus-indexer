// Builds a small integer scale for count axes: a top bound a little above the
// maximum and evenly spaced ticks, including zero.
export function integerScale(max) {
    if (max <= 0) {
        return { top: 1, ticks: [1, 0] };
    }

    const rough = max / 3;
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    const residual = rough / magnitude;
    const factor = residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 5 ? 5 : 10;
    const step = Math.max(1, factor * magnitude);
    const top = Math.max(step, Math.ceil(max / step) * step);
    const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, index) => top - index * step);

    return { top, ticks };
}
