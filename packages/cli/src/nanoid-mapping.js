const NANOID_ENDPOINT = "/api/v1/admin/hierarchical-content-nodes/nanoids";
const PAGE_SIZE = 1000;

// Reads the nanoid of every file-backed node and book root. A source is matched
// by markdown_source_file or by book:<slug>, so a re-import keeps the existing
// /documents/<nanoid>/ links.
export async function fetchNanoidMapping(api) {
    const mapping = new Map();
    let cursor = null;

    while (true) {
        const query = cursor === null ? `?page_size=${PAGE_SIZE}` : `?page_size=${PAGE_SIZE}&cursor=${cursor}`;
        const page = await api.getPage(`${NANOID_ENDPOINT}${query}`);

        for (const row of page.data) {
            mapping.set(row.markdown_source_file ?? `book:${row.slug}`, row.nanoid);
        }

        if (page.next_cursor === null) {
            return mapping;
        }

        cursor = page.next_cursor;
    }
}
