export const IMPORTS_PAGE_SIZE = 50;

export function parseImportsPage(raw) {
    const page = Number.parseInt(raw ?? "1", 10);

    return Number.isInteger(page) && page > 0 ? page : 1;
}

export function importsTotalPages(total) {
    return Math.max(1, Math.ceil(Number(total ?? 0) / IMPORTS_PAGE_SIZE));
}
