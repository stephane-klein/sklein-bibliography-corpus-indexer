const MAX_TITLE_SLUG_LENGTH = 100;
const SECTION_PREFIX = /^§\s*\d+[.:]?\s*/;

export function slugifyTitle(value) {
    return String(value ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}

function truncateSlug(value, max) {
    if (value.length <= max) return value;

    const cut = value.slice(0, max);
    const lastDash = cut.lastIndexOf("-");

    return (lastDash > 0 ? cut.slice(0, lastDash) : cut).replace(/-+$/, "");
}

export function importTitleSlug(title) {
    return (
        truncateSlug(slugifyTitle(String(title ?? "").replace(SECTION_PREFIX, "")), MAX_TITLE_SLUG_LENGTH) || "untitled"
    );
}
