export const COLLECTION_NANOID_PATTERN = /^[0-9a-z]{10}$/;
export const COLLECTION_SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const COLLECTION_PATH_PATTERN = /^\/collections\/([0-9a-z]{10})(?:\/([a-z0-9]+(?:-[a-z0-9]+)*))?\/?$/;

export class CollectionReferenceError extends Error {}

export function parseCollectionUrl(value) {
    if (typeof value !== "string" || value.trim().length === 0) {
        return null;
    }

    let url;

    try {
        url = new URL(value.trim(), "http://localhost");
    } catch {
        return null;
    }

    const match = COLLECTION_PATH_PATTERN.exec(url.pathname);

    return match ? { nanoid: match[1], slug: match[2] ?? null } : null;
}

// Reads the three mutually exclusive references from a tool argument object.
// The returned value is null when the tool should search the whole corpus.
export function collectionReferenceFromArgs(args) {
    const provided = [
        ["nanoid", args.collection_nanoid],
        ["slug", args.collection_slug],
        ["url", args.collection_url],
    ].filter(([, value]) => typeof value === "string" && value.trim().length > 0);

    if (provided.length > 1) {
        throw new CollectionReferenceError(
            "Provide at most one of collection_nanoid, collection_slug and collection_url.",
        );
    }

    if (provided.length === 0) {
        return null;
    }

    return { type: provided[0][0], value: provided[0][1].trim() };
}

export function collectionUrl(origin, collection) {
    if (typeof origin !== "string" || origin.length === 0) {
        return null;
    }

    return `${origin.replace(/\/+$/u, "")}/collections/${collection.nanoid}/${collection.slug}/`;
}
