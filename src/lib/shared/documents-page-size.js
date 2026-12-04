// The documents page asks the server for a page size that fits the viewport.
// The URL keeps the value so the SSR render and the pagination links agree.
export const DOCUMENTS_PAGE_SIZE_PARAM = "page_size";
export const DOCUMENTS_PAGE_SIZE_DEFAULT = 15;
export const DOCUMENTS_PAGE_SIZE_MIN = 1;
export const DOCUMENTS_PAGE_SIZE_MAX = 50;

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
