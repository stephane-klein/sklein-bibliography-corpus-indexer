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
