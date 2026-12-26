// Formats a timestamp as a short date in the given language, for example
// "9 déc. 2026" in French and "Dec 9, 2026" in English. The caller passes the
// locale so the rendering follows the page language and not the browser one.
export function formatDate(value, locale) {
    return new Date(value).toLocaleDateString(locale, {
        year: "numeric",
        month: "short",
        day: "numeric",
    });
}

// Formats a timestamp as a readable date and time, for example
// "9 déc. 2026, 11:20" in French and "Dec 9, 2026, 11:20 AM" in English.
// Europe/Paris keeps the server render and the hydrated browser on the same time.
export function formatDateTime(value, locale) {
    if (!value) return "—";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "—";

    return new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Europe/Paris",
    }).format(date);
}
