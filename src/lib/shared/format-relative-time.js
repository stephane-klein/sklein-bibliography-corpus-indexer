const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 60 * SECONDS_PER_MINUTE;
const SECONDS_PER_DAY = 24 * SECONDS_PER_HOUR;
const DAYS_PER_MONTH = 30;
const DAYS_PER_YEAR = 365;

// Formats a timestamp as a relative time in the given language, for example
// "il y a 5 minutes" in French and "5 minutes ago" in English. Under one
// minute returns the caller's justNow label. An invalid value returns "—".
export function formatRelativeTime(value, locale, now = Date.now(), { justNow = "just now" } = {}) {
    if (!value) return "—";

    const timestamp = new Date(value).getTime();

    if (!Number.isFinite(timestamp)) return "—";

    const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "long" });
    const seconds = Math.max(0, Math.round((now - timestamp) / 1000));

    if (seconds < SECONDS_PER_MINUTE) {
        return justNow;
    }

    if (seconds < SECONDS_PER_HOUR) {
        return formatter.format(-Math.floor(seconds / SECONDS_PER_MINUTE), "minute");
    }

    if (seconds < SECONDS_PER_DAY) {
        return formatter.format(-Math.floor(seconds / SECONDS_PER_HOUR), "hour");
    }

    const days = Math.floor(seconds / SECONDS_PER_DAY);

    if (days < 30) {
        return formatter.format(-days, "day");
    }

    if (days < DAYS_PER_YEAR) {
        return formatter.format(-Math.floor(days / DAYS_PER_MONTH), "month");
    }

    return formatter.format(-Math.floor(days / DAYS_PER_YEAR), "year");
}
