// Formatting shared by the three activity pages. Timestamps are stored in UTC
// and rendered in Europe/Paris so the SSR HTML and the hydrated client agree.
// Calendar days from activity_days are already Europe/Paris days: format them
// as plain dates at noon UTC to avoid any timezone shift.

export const ACTIVITY_TIME_ZONE = "Europe/Paris";

export function formatActivityTime(value, locale) {
    return new Intl.DateTimeFormat(locale, {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: ACTIVITY_TIME_ZONE,
    }).format(new Date(value));
}

export function formatActivityDay(value, locale) {
    return new Intl.DateTimeFormat(locale, {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: ACTIVITY_TIME_ZONE,
    }).format(new Date(value));
}

export function formatActivityDateOnly(day, locale) {
    return new Intl.DateTimeFormat(locale, {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
    }).format(new Date(`${day}T12:00:00Z`));
}

export function formatActivityShortDate(day, locale) {
    return new Intl.DateTimeFormat(locale, {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
    }).format(new Date(`${day}T12:00:00Z`));
}

export function formatActivityDuration(seconds, locale) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const formatUnit = (value, unit) =>
        new Intl.NumberFormat(locale, {
            style: "unit",
            unit,
            unitDisplay: "short",
        }).format(value);

    if (total < 60) {
        return formatUnit(total, "second");
    }

    const minutes = Math.floor(total / 60);

    if (minutes < 60) {
        return formatUnit(minutes, "minute");
    }

    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;

    if (remainingMinutes === 0) {
        return formatUnit(hours, "hour");
    }

    return `${formatUnit(hours, "hour")} ${formatUnit(remainingMinutes, "minute")}`;
}

export function formatActivityHourNumber(hour) {
    return String(hour).padStart(2, "0");
}
