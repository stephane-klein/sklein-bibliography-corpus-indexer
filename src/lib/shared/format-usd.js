export function formatUsd(value) {
    if (value === null || value === undefined) return "—";

    const number = Number(value);

    if (!Number.isFinite(number)) return "—";
    if (number === 0) return "$0";
    if (number < 0.000001) return "< $0.000001";

    return `$${number.toFixed(6)}`;
}
