import { sql } from "#lib/server/pg.js";
import {
    COLLECTION_NANOID_PATTERN,
    COLLECTION_SLUG_PATTERN,
    CollectionReferenceError,
    parseCollectionUrl,
} from "./collection-url.js";

// Resolves a reference to a collection. A nanoid and a URL resolve any
// collection can_view_collection allows the viewer: own collections, public
// published collections and shared collections. A slug is resolved for the
// token owner, because slugs are unique per owner.
export async function resolveCollection(reference, userId) {
    if (reference === null) {
        return null;
    }

    if (reference.type === "nanoid") {
        if (!COLLECTION_NANOID_PATTERN.test(reference.value)) {
            throw new CollectionReferenceError("The 'collection_nanoid' field must be a 10-character nanoid.");
        }

        return await findByNanoid(reference.value, userId);
    }

    if (reference.type === "slug") {
        if (!COLLECTION_SLUG_PATTERN.test(reference.value)) {
            throw new CollectionReferenceError(
                "The 'collection_slug' field must be lowercase letters, digits and hyphens.",
            );
        }

        if (typeof userId !== "string" || userId.length === 0) {
            return null;
        }

        return await findByOwnerSlug(userId, reference.value);
    }

    const parsed = parseCollectionUrl(reference.value);

    if (parsed === null) {
        throw new CollectionReferenceError("The 'collection_url' field must be a /collections/<nanoid>/<slug>/ URL.");
    }

    return await findByNanoid(parsed.nanoid, userId);
}

// Expands the collection items to their full subtree: a book item selects the
// book root and every chapter below it.
export async function resolveCollectionNodeIds(collectionId) {
    const rows = await sql`
        WITH RECURSIVE scope AS (
            SELECT n.id
              FROM collection_items ci
              JOIN hierarchical_content_nodes n ON n.nanoid = ci.node_nanoid
             WHERE ci.collection_id = ${collectionId}
            UNION
            SELECT child.id
              FROM hierarchical_content_nodes child
              JOIN scope ON child.parent_id = scope.id
        )
        SELECT id FROM scope
    `;

    return rows.map((row) => row.id);
}

async function findByNanoid(nanoid, userId) {
    const [row] = await sql`
        SELECT c.id, c.nanoid, c.slug, c.title, c.draft, c.visibility, c.owner_user_id, u.display_name AS owner_display_name
          FROM collections c
          JOIN users u ON u.id = c.owner_user_id
         WHERE c.nanoid = ${nanoid}
           AND can_view_collection(c.id, ${userId})
    `;

    return row ?? null;
}

async function findByOwnerSlug(userId, slug) {
    const [row] = await sql`
        SELECT c.id, c.nanoid, c.slug, c.title, c.draft, c.visibility, c.owner_user_id, u.display_name AS owner_display_name
          FROM collections c
          JOIN users u ON u.id = c.owner_user_id
         WHERE c.owner_user_id = ${userId}
           AND c.slug = ${slug}
    `;

    return row ?? null;
}
