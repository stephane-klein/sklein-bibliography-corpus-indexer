// Resolves the item references of a collection payload to content node nanoids.
// A reference is either a node nanoid or a node slug. The corpus is unlogged and
// its slugs follow the source paths, so the stored reference must be the nanoid:
// assign-nanoids pins it in the source and a re-import keeps it.

export function buildItemIndex(rows) {
    const byNanoid = new Map(rows.map((row) => [row.nanoid, row]));
    const bySlug = new Map(rows.map((row) => [row.slug, row]));

    return { byNanoid, bySlug };
}

// A bare value can match a nanoid and a slug at once, for example "democratie".
// The nanoid wins, so the resolution never depends on what the corpus contains.
export function matchItemReference(reference, index) {
    return index.byNanoid.get(reference) ?? index.bySlug.get(reference) ?? null;
}

export function resolveCollectionItems(references, index) {
    const referenceByNanoid = new Map();
    const unknown = [];
    const duplicates = [];

    for (const reference of references) {
        const row = matchItemReference(reference, index);

        if (row === null) {
            unknown.push(reference);
            continue;
        }

        const previous = referenceByNanoid.get(row.nanoid);

        if (previous === undefined) {
            referenceByNanoid.set(row.nanoid, reference);
            continue;
        }

        if (previous !== reference) {
            duplicates.push([previous, reference]);
        }
    }

    return { nanoids: [...referenceByNanoid.keys()], unknown, duplicates };
}
