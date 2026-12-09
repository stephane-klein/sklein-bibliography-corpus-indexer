// Content node sync batch planning. The route loads the existing rows, then
// asks this module which row each upsert item targets and which nanoid it must
// store. The function is pure: it reads plain rows and returns a decision, so
// the re-import and duplicate rules are tested without a database.
// planApiTokenChange() and planUserSync() are the models this follows.
export class SyncError extends Error {
    constructor(status, detail) {
        super(detail);
        this.status = status;
        this.detail = detail;
    }
}

// items are normalized upsert items; existingRows come from the slug, path and
// nanoid lookups. The returned Map is keyed by slug. A null nanoid means the
// database default generates one at insert time.
export function planContentNodeIdentities({ items, existingRows }) {
    const bySlug = new Map(existingRows.map((row) => [row.slug, row]));
    const byPath = new Map(
        existingRows.filter((row) => row.markdown_source_file !== null).map((row) => [row.markdown_source_file, row]),
    );
    const byNanoid = new Map(existingRows.map((row) => [row.nanoid, row]));
    const payloadNanoids = new Map();
    const claimedNodeIds = new Map();

    return new Map(
        items.map((item) => {
            const nanoid = item.nanoid ?? null;
            const path = item.markdown_source_file ?? null;

            if (nanoid !== null) {
                const owner = payloadNanoids.get(nanoid);

                if (owner !== undefined) {
                    throw new SyncError(422, `duplicate nanoid in upsert: ${nanoid} (${owner} and ${item.slug})`);
                }

                payloadNanoids.set(nanoid, item.slug);
            }

            const candidates = [
                bySlug.get(item.slug),
                path === null ? null : byPath.get(path),
                nanoid === null ? null : byNanoid.get(nanoid),
            ].filter((row) => row !== undefined && row !== null);

            if (new Set(candidates.map((row) => row.id)).size > 1) {
                throw new SyncError(409, `slug, markdown_source_file and nanoid of ${item.slug} name different nodes`);
            }

            const existing = candidates[0] ?? null;

            if (existing !== null) {
                const owner = claimedNodeIds.get(existing.id);

                if (owner !== undefined) {
                    throw new SyncError(422, `two upsert items target the same node: ${existing.slug}`);
                }

                claimedNodeIds.set(existing.id, item.slug);
            }

            return [item.slug, { existing, nanoid: nanoid ?? existing?.nanoid ?? null }];
        }),
    );
}
