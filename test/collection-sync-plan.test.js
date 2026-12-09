import assert from "node:assert/strict";
import test from "node:test";

import { SyncError, planCollectionSync, validateCollectionSync } from "../src/lib/server/collection-sync.js";

function upsertItem(overrides) {
    return {
        owner_email: "owner@example.com",
        ownerUserId: "user-1",
        slug: "democratie",
        nanoid: undefined,
        title: "Démocratie",
        body_html: "<p>Body</p>",
        items: [],
        ...overrides,
    };
}

function existingCollection(overrides) {
    return {
        id: 1,
        owner_user_id: "user-1",
        slug: "democratie",
        nanoid: "aaaaaaaaaa",
        ...overrides,
    };
}

test("inserts a new collection and its items", () => {
    const plan = planCollectionSync({
        upsertItems: [upsertItem({ items: ["aaaaaaaaaa", "bbbbbbbbbb"] })],
        deleteTargets: [],
        existingCollections: [],
        existingItems: [],
    });

    assert.equal(plan.collectionInserts.length, 1);
    assert.equal(plan.collectionInserts[0].key, "user-1\u0000democratie");
    assert.deepEqual(
        plan.itemInserts.map((item) => [item.collectionKey, item.nodeNanoid]),
        [
            ["user-1\u0000democratie", "aaaaaaaaaa"],
            ["user-1\u0000democratie", "bbbbbbbbbb"],
        ],
    );
    assert.deepEqual(plan.summary, { created: 1, updated: 0, deleted: 0, itemsAdded: 2, itemsRemoved: 0 });
});

test("updates an existing collection and diffs its items", () => {
    const plan = planCollectionSync({
        upsertItems: [upsertItem({ items: ["aaaaaaaaaa", "cccccccccc"] })],
        deleteTargets: [],
        existingCollections: [existingCollection()],
        existingItems: [
            { collection_id: 1, node_nanoid: "aaaaaaaaaa" },
            { collection_id: 1, node_nanoid: "bbbbbbbbbb" },
        ],
    });

    assert.equal(plan.collectionUpdates.length, 1);
    assert.deepEqual(plan.itemInserts, [{ collectionId: 1, nodeNanoid: "cccccccccc" }]);
    assert.deepEqual(plan.itemDeletes, [{ collectionId: 1, nodeNanoid: "bbbbbbbbbb" }]);
    assert.deepEqual(plan.summary, { created: 0, updated: 1, deleted: 0, itemsAdded: 1, itemsRemoved: 1 });
});

test("renames a collection found by nanoid when the slug changes", () => {
    const plan = planCollectionSync({
        upsertItems: [upsertItem({ slug: "new-slug", nanoid: "aaaaaaaaaa" })],
        deleteTargets: [],
        existingCollections: [existingCollection({ slug: "old-slug" })],
        existingItems: [],
    });

    assert.equal(plan.collectionUpdates.length, 1);
    assert.equal(plan.collectionUpdates[0].id, 1);
    assert.equal(plan.collectionUpdates[0].slug, "new-slug");
    assert.equal(plan.collectionInserts.length, 0);
});

test("keeps the nanoid of an existing collection when the payload omits it", () => {
    const plan = planCollectionSync({
        upsertItems: [upsertItem({})],
        deleteTargets: [],
        existingCollections: [existingCollection({ nanoid: "bbbbbbbbbb" })],
        existingItems: [],
    });

    assert.equal(plan.collectionUpdates.length, 1);
    assert.equal(plan.collectionUpdates[0].id, 1);
});

test("rejects a nanoid that belongs to another owner", () => {
    assert.throws(
        () =>
            planCollectionSync({
                upsertItems: [upsertItem({ slug: "new-slug", nanoid: "aaaaaaaaaa" })],
                deleteTargets: [],
                existingCollections: [existingCollection({ owner_user_id: "user-2" })],
                existingItems: [],
            }),
        (error) => error instanceof SyncError && error.status === 409,
    );
});

test("rejects two upsert items with the same owner and slug", () => {
    assert.throws(
        () =>
            planCollectionSync({
                upsertItems: [upsertItem({}), upsertItem({})],
                deleteTargets: [],
                existingCollections: [],
                existingItems: [],
            }),
        (error) => error instanceof SyncError && error.status === 422,
    );
});

test("rejects two upsert items with the same nanoid", () => {
    assert.throws(
        () =>
            planCollectionSync({
                upsertItems: [
                    upsertItem({ slug: "first", nanoid: "aaaaaaaaaa" }),
                    upsertItem({ slug: "second", nanoid: "aaaaaaaaaa" }),
                ],
                deleteTargets: [],
                existingCollections: [],
                existingItems: [],
            }),
        (error) => error instanceof SyncError && error.status === 422,
    );
});

test("deletes an existing collection", () => {
    const plan = planCollectionSync({
        upsertItems: [],
        deleteTargets: [{ owner_email: "owner@example.com", ownerUserId: "user-1", slug: "democratie" }],
        existingCollections: [existingCollection()],
        existingItems: [],
    });

    assert.deepEqual(plan.collectionDeletes, [{ id: 1 }]);
    assert.deepEqual(plan.summary, { created: 0, updated: 0, deleted: 1, itemsAdded: 0, itemsRemoved: 0 });
});

test("rejects a collection present in both upsert and delete", () => {
    assert.throws(
        () =>
            planCollectionSync({
                upsertItems: [upsertItem({})],
                deleteTargets: [{ owner_email: "owner@example.com", ownerUserId: "user-1", slug: "democratie" }],
                existingCollections: [existingCollection()],
                existingItems: [],
            }),
        (error) => error instanceof SyncError && error.status === 422,
    );
});

test("rejects a body over the byte limit", () => {
    assert.throws(
        () =>
            validateCollectionSync({
                upsert: [
                    {
                        owner_email: "owner@example.com",
                        slug: "democratie",
                        title: "Démocratie",
                        body_html: "a".repeat(262145),
                    },
                ],
            }),
        (error) => error instanceof SyncError && error.status === 422,
    );
});

test("rejects a body using classes outside the contract", () => {
    assert.throws(
        () =>
            validateCollectionSync({
                upsert: [
                    {
                        owner_email: "owner@example.com",
                        slug: "democratie",
                        title: "Démocratie",
                        body_html: '<p class="rounded-lg shadow-xl">Body</p>',
                    },
                ],
            }),
        (error) => error instanceof SyncError && error.status === 422 && /rounded-lg, shadow-xl/.test(error.detail),
    );
});

test("accepts a body that uses the contract", () => {
    const { upsert } = validateCollectionSync({
        upsert: [
            {
                owner_email: "owner@example.com",
                slug: "democratie",
                title: "Démocratie",
                body_html:
                    '<section class="year-group"><article class="entry entry-le entry-theme-justice mt-2">x</article></section>',
            },
        ],
    });

    assert.equal(upsert.length, 1);
});

test("rejects duplicate items in one collection", () => {
    assert.throws(
        () =>
            validateCollectionSync({
                upsert: [
                    {
                        owner_email: "owner@example.com",
                        slug: "democratie",
                        title: "Démocratie",
                        items: ["aaaaaaaaaa", "aaaaaaaaaa"],
                    },
                ],
            }),
        (error) => error instanceof SyncError && error.status === 422,
    );
});

test("accepts a valid body and applies the defaults", () => {
    const validated = validateCollectionSync({
        upsert: [{ owner_email: "owner@example.com", slug: "democratie", title: "Démocratie" }],
    });

    assert.equal(validated.upsert.length, 1);
    assert.equal(validated.upsert[0].body_html, "");
    assert.deepEqual(validated.upsert[0].items, []);
    assert.deepEqual(validated.delete, []);
    assert.equal(validated.dryRun, false);
});
