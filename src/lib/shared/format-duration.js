// Formats an elapsed time in seconds with a compact, language-neutral label.
// Under a minute keeps seconds; under an hour keeps minutes and zero-padded
// seconds; longer durations keep hours and minutes.
export function formatElapsedDuration(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));

    if (total < 60) {
        return `${total} s`;
    }

    const minutes = Math.floor(total / 60);
    const remainingSeconds = total % 60;

    if (minutes < 60) {
        return remainingSeconds === 0
            ? `${minutes} min`
            : `${minutes} min ${String(remainingSeconds).padStart(2, "0")} s`;
    }

    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;

    return remainingMinutes === 0 ? `${hours} h` : `${hours} h ${remainingMinutes} min`;
}

// Returns elapsed seconds between two timestamps, or null when the start is
// missing or invalid. A missing end uses the current time for a running row.
export function elapsedSeconds(startValue, endValue = null) {
    if (!startValue) return null;

    const start = new Date(startValue).getTime();

    if (!Number.isFinite(start)) return null;

    const end = endValue === null || endValue === undefined ? Date.now() : new Date(endValue).getTime();

    if (!Number.isFinite(end)) return null;

    return Math.max(0, Math.round((end - start) / 1000));
}
