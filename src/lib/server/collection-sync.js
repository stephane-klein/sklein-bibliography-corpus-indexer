import { safeParse } from "valibot";
import { collectionSyncSchema } from "#lib/server/api-schemas/collection.js";

const STYLE_BLOCK_PATTERN = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const SCOPED_STYLE_PATTERN = /^\s*@scope\s*\(\s*\.page-body\s*\)\s*\{/;

const MAX_BATCH_SIZE = 1000;
const MAX_ITEMS_PER_COLLECTION = 500;
const MAX_SHARES_PER_COLLECTION = 500;
const MAX_BODY_BYTES = 262144;
const MAX_SCRIPT_BYTES = 65536;

export class SyncError extends Error {
    constructor(status, detail) {
        super(detail);
        this.status = status;
        this.detail = detail;
    }
}

export function collectionKey(ownerUserId, slug) {
    return `${ownerUserId}\u0000${slug}`;
}

// Validates the request body before the route resolves owners. The byte limit
// is checked here because the database CHECK counts bytes, not characters.
export function validateCollectionSync(body) {
    const parsed = safeParse(collectionSyncSchema, body);

    if (!parsed.success) {
        throw new SyncError(422, parsed.issues[0].message);
    }

    const { upsert, delete: deleteTargets, dry_run: dryRun } = parsed.output;

    if (upsert.length + deleteTargets.length === 0) {
        throw new SyncError(400, "upsert or delete must contain at least one item");
    }

    if (upsert.length + deleteTargets.length > MAX_BATCH_SIZE) {
        throw new SyncError(422, `batch size must not exceed ${MAX_BATCH_SIZE} items`);
    }

    for (const item of upsert) {
        if (Buffer.byteLength(item.body_html, "utf8") > MAX_BODY_BYTES) {
            throw new SyncError(422, `body_html of ${item.slug} must not exceed ${MAX_BODY_BYTES} bytes`);
        }

        if (Buffer.byteLength(item.body_js, "utf8") > MAX_SCRIPT_BYTES) {
            throw new SyncError(422, `body_js of ${item.slug} must not exceed ${MAX_SCRIPT_BYTES} bytes`);
        }

        for (const match of item.body_html.matchAll(STYLE_BLOCK_PATTERN)) {
            if (!SCOPED_STYLE_PATTERN.test(match[1])) {
                throw new SyncError(
                    422,
                    `body_html of ${item.slug} has a <style> block that is not wrapped in @scope (.page-body) { ... }`,
                );
            }
        }

        if (item.items.length > MAX_ITEMS_PER_COLLECTION) {
            throw new SyncError(422, `items of ${item.slug} must not exceed ${MAX_ITEMS_PER_COLLECTION} entries`);
        }

        if (item.shared_with.length > MAX_SHARES_PER_COLLECTION) {
            throw new SyncError(
                422,
                `shared_with of ${item.slug} must not exceed ${MAX_SHARES_PER_COLLECTION} entries`,
            );
        }
    }

    return {
        upsert: upsert.map((item) => ({
            ...item,
            shared_with: item.shared_with.map((entry) => entry.trim().toLowerCase()),
        })),
        delete: deleteTargets,
        dryRun,
    };
}

// Decides the whole sync from rows already loaded from the database. The route
// resolves the owner emails, loads the existing collections and items, then
// applies the plan. The function is pure, so the conflict rules are tested
// without a database.
export function planCollectionSync({
    upsertItems,
    deleteTargets,
    existingCollections,
    existingItems,
    existingShares = [],
}) {
    const existingByOwnerSlug = new Map(
        existingCollections.map((row) => [collectionKey(row.owner_user_id, row.slug), row]),
    );
    const existingByNanoid = new Map(existingCollections.map((row) => [row.nanoid, row]));
    const existingItemsByCollection = new Map();

    for (const row of existingItems) {
        const entries = existingItemsByCollection.get(row.collection_id) ?? new Set();
        entries.add(row.node_nanoid);
        existingItemsByCollection.set(row.collection_id, entries);
    }

    const existingSharesByCollection = new Map();

    for (const row of existingShares) {
        const entries = existingSharesByCollection.get(row.collection_id) ?? new Set();
        entries.add(row.user_id);
        existingSharesByCollection.set(row.collection_id, entries);
    }

    const claimedCollectionIds = new Map();
    const claimedPayloadNanoids = new Map();
    const claimedSlugs = new Map();
    const collectionInserts = [];
    const collectionUpdates = [];
    const collectionDeletes = [];
    const itemInserts = [];
    const itemDeletes = [];
    const shareInserts = [];
    const shareDeletes = [];

    for (const item of upsertItems) {
        const key = collectionKey(item.ownerUserId, item.slug);

        if (claimedSlugs.has(key)) {
            throw new SyncError(422, `duplicate slug in upsert for ${item.owner_email}: ${item.slug}`);
        }
        claimedSlugs.set(key, item.slug);

        if (item.nanoid) {
            const payloadOwner = claimedPayloadNanoids.get(item.nanoid);

            if (payloadOwner !== undefined) {
                throw new SyncError(
                    422,
                    `duplicate nanoid in upsert: ${item.nanoid} (${payloadOwner} and ${item.slug})`,
                );
            }

            claimedPayloadNanoids.set(item.nanoid, item.slug);
        }

        const bySlug = existingByOwnerSlug.get(key) ?? null;
        const byNanoid = item.nanoid ? (existingByNanoid.get(item.nanoid) ?? null) : null;

        if (bySlug !== null && byNanoid !== null && bySlug.id !== byNanoid.id) {
            throw new SyncError(409, `slug ${item.slug} and nanoid ${item.nanoid} name different collections`);
        }

        const existing = bySlug ?? byNanoid;

        if (existing !== null) {
            if (existing.owner_user_id !== item.ownerUserId) {
                throw new SyncError(409, `nanoid ${item.nanoid} belongs to another owner`);
            }

            if (item.nanoid && existing.nanoid !== item.nanoid) {
                throw new SyncError(409, `nanoid of ${item.slug} is immutable`);
            }

            const claimedBy = claimedCollectionIds.get(existing.id);

            if (claimedBy !== undefined) {
                throw new SyncError(422, `two upsert items target the same collection: ${existing.slug}`);
            }
            claimedCollectionIds.set(existing.id, item.slug);

            collectionUpdates.push({
                id: existing.id,
                key,
                nanoid: existing.nanoid,
                slug: item.slug,
                title: item.title,
                draft: item.draft,
                visibility: item.visibility,
                bodyHtml: item.body_html,
                bodyJs: item.body_js,
            });

            const desired = new Set(item.items);
            const current = existingItemsByCollection.get(existing.id) ?? new Set();

            for (const nodeNanoid of desired) {
                if (!current.has(nodeNanoid)) {
                    itemInserts.push({ collectionId: existing.id, nodeNanoid });
                }
            }

            for (const nodeNanoid of current) {
                if (!desired.has(nodeNanoid)) {
                    itemDeletes.push({ collectionId: existing.id, nodeNanoid });
                }
            }

            const desiredShares = new Set(item.sharedUserIds);
            const currentShares = existingSharesByCollection.get(existing.id) ?? new Set();

            for (const userId of desiredShares) {
                if (!currentShares.has(userId)) {
                    shareInserts.push({ collectionId: existing.id, userId });
                }
            }

            for (const userId of currentShares) {
                if (!desiredShares.has(userId)) {
                    shareDeletes.push({ collectionId: existing.id, userId });
                }
            }
        } else {
            collectionInserts.push({
                key,
                ownerUserId: item.ownerUserId,
                slug: item.slug,
                nanoid: item.nanoid ?? null,
                title: item.title,
                draft: item.draft,
                visibility: item.visibility,
                bodyHtml: item.body_html,
                bodyJs: item.body_js,
            });

            for (const nodeNanoid of new Set(item.items)) {
                itemInserts.push({ collectionKey: key, nodeNanoid });
            }

            for (const userId of new Set(item.sharedUserIds)) {
                shareInserts.push({ collectionKey: key, userId });
            }
        }
    }

    for (const target of deleteTargets) {
        const existing = target.nanoid
            ? (existingByNanoid.get(target.nanoid) ?? null)
            : (existingByOwnerSlug.get(collectionKey(target.ownerUserId, target.slug)) ?? null);

        if (existing === null) {
            continue;
        }

        // A nanoid identifies the collection alone. The owner is only compared
        // when the target carries one, because a slug is resolved through it.
        if (target.ownerUserId != null && existing.owner_user_id !== target.ownerUserId) {
            throw new SyncError(409, `collection ${target.nanoid ?? target.slug} belongs to another owner`);
        }

        if (claimedCollectionIds.has(existing.id)) {
            throw new SyncError(422, `collection ${existing.slug} is present in both upsert and delete`);
        }

        claimedCollectionIds.set(existing.id, existing.slug);
        collectionDeletes.push({ id: existing.id });
    }

    return {
        collectionInserts,
        collectionUpdates,
        collectionDeletes,
        itemInserts,
        itemDeletes,
        shareInserts,
        shareDeletes,
        summary: {
            created: collectionInserts.length,
            updated: collectionUpdates.length,
            deleted: collectionDeletes.length,
            itemsAdded: itemInserts.length,
            itemsRemoved: itemDeletes.length,
        },
    };
}
