// Formats a stored UTC date as a readable day. The value is computed on the
// server so the browser renders the same text and no hydration mismatch
// appears. UTC keeps the day stable whatever the reader's timezone.
export function formatDay(isoDate, locale) {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(isoDate));
}
