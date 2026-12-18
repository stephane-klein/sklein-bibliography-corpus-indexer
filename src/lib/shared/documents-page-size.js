// The documents page asks the server for a page size that fits the viewport.
// The URL keeps the value so the SSR render and the pagination links agree.
export const DOCUMENTS_PAGE_SIZE_PARAM = "page_size";
export const DOCUMENTS_PAGE_SIZE_DEFAULT = 25;
// The automatic fit and the server both keep at least 25 rows. A shorter
// window scrolls instead of showing fewer results.
export const DOCUMENTS_PAGE_SIZE_MIN = 25;
// The largest page the server accepts. The automatic fit stays below this:
// a fixed choice of 500 rows is explicit, but it must remain manageable.
export const DOCUMENTS_PAGE_SIZE_MAX = 500;
export const DOCUMENTS_AUTO_PAGE_SIZE_MAX = 50;
export const DOCUMENTS_PAGE_SIZE_AUTO = "auto";
export const DOCUMENTS_PAGE_SIZE_OPTIONS = [25, 50, 100, 200, 500];

// localStorage keeps the reader's choice across visits. The server cannot read
// it, so the existing page-size cookie still gives the first render a hint.
export const DOCUMENTS_PAGE_SIZE_PREFERENCE_KEY = "documents_page_size_preference";

// The last measured size gives the next visit a better first render. The
// client still corrects it when the viewport changed.
export const DOCUMENTS_PAGE_SIZE_COOKIE = "documents_page_size";
export const DOCUMENTS_PAGE_SIZE_MAX_AGE = 34_560_000;

export function clampDocumentsPageSize(value) {
    if (value === null || value === undefined || value === "") {
        return DOCUMENTS_PAGE_SIZE_DEFAULT;
    }

    const parsed = typeof value === "number" ? value : Number(value);

    if (!Number.isInteger(parsed)) {
        return DOCUMENTS_PAGE_SIZE_DEFAULT;
    }

    return Math.min(Math.max(parsed, DOCUMENTS_PAGE_SIZE_MIN), DOCUMENTS_PAGE_SIZE_MAX);
}

export function normalizeDocumentsPageSizePreference(value) {
    if (value === DOCUMENTS_PAGE_SIZE_AUTO) {
        return DOCUMENTS_PAGE_SIZE_AUTO;
    }

    const parsed = typeof value === "number" ? value : Number(value);

    return DOCUMENTS_PAGE_SIZE_OPTIONS.includes(parsed) ? String(parsed) : DOCUMENTS_PAGE_SIZE_AUTO;
}
