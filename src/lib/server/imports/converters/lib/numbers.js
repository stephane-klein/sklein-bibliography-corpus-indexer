export function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);

    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Rounds a half to the even number, as Python does.
export function round(value) {
    const floor = Math.floor(value);
    const rest = value - floor;

    if (rest !== 0.5) return Math.round(value);

    return floor % 2 === 0 ? floor : floor + 1;
}

export const roundTo = (value, digits) => Number(value.toFixed(digits));

export const range = (start, end, step = 1) =>
    Array.from({ length: Math.max(0, Math.ceil((end - start) / step)) }, (_, index) => start + index * step);
