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
        draft: true,
        visibility: "private",
        sharedUserIds: [],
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
    assert.equal(plan.collectionInserts[0].draft, true);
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

test("stores the draft and visibility values on insert and update", () => {
    const insertPlan = planCollectionSync({
        upsertItems: [upsertItem({ draft: false, visibility: "public" })],
        deleteTargets: [],
        existingCollections: [],
        existingItems: [],
    });
    const updatePlan = planCollectionSync({
        upsertItems: [upsertItem({ draft: false, visibility: "public" })],
        deleteTargets: [],
        existingCollections: [existingCollection()],
        existingItems: [],
    });

    assert.equal(insertPlan.collectionInserts[0].draft, false);
    assert.equal(insertPlan.collectionInserts[0].visibility, "public");
    assert.equal(updatePlan.collectionUpdates[0].draft, false);
    assert.equal(updatePlan.collectionUpdates[0].visibility, "public");
});

test("plans share inserts on a new collection", () => {
    const plan = planCollectionSync({
        upsertItems: [upsertItem({ visibility: "shared", sharedUserIds: ["user-2", "user-3"] })],
        deleteTargets: [],
        existingCollections: [],
        existingItems: [],
        existingShares: [],
    });

    assert.deepEqual(plan.shareInserts, [
        { collectionKey: "user-1\u0000democratie", userId: "user-2" },
        { collectionKey: "user-1\u0000democratie", userId: "user-3" },
    ]);
    assert.deepEqual(plan.shareDeletes, []);
});

test("diffs the share list of an existing collection", () => {
    const plan = planCollectionSync({
        upsertItems: [upsertItem({ visibility: "shared", sharedUserIds: ["user-2", "user-4"] })],
        deleteTargets: [],
        existingCollections: [existingCollection()],
        existingItems: [],
        existingShares: [
            { collection_id: 1, user_id: "user-2" },
            { collection_id: 1, user_id: "user-3" },
        ],
    });

    assert.deepEqual(plan.shareInserts, [{ collectionId: 1, userId: "user-4" }]);
    assert.deepEqual(plan.shareDeletes, [{ collectionId: 1, userId: "user-3" }]);
});

test("defaults draft to true and visibility to private", () => {
    const omitted = validateCollectionSync({
        upsert: [
            {
                owner_email: "owner@example.com",
                slug: "democratie",
                title: "Démocratie",
            },
        ],
    });
    const published = validateCollectionSync({
        upsert: [
            {
                owner_email: "owner@example.com",
                slug: "democratie",
                title: "Démocratie",
                draft: false,
                visibility: "shared",
                shared_with: [" Bob@Example.com "],
            },
        ],
    });

    assert.equal(omitted.upsert[0].draft, true);
    assert.equal(omitted.upsert[0].visibility, "private");
    assert.deepEqual(omitted.upsert[0].shared_with, []);
    assert.equal(published.upsert[0].draft, false);
    assert.equal(published.upsert[0].visibility, "shared");
    assert.deepEqual(published.upsert[0].shared_with, ["bob@example.com"]);
});

test("rejects an unknown visibility, duplicate shared emails and the owner email", () => {
    const base = {
        owner_email: "owner@example.com",
        slug: "democratie",
        title: "Démocratie",
    };

    assert.throws(
        () => validateCollectionSync({ upsert: [{ ...base, visibility: "friends" }] }),
        (error) => error instanceof SyncError && error.status === 422,
    );
    assert.throws(
        () =>
            validateCollectionSync({
                upsert: [{ ...base, shared_with: ["bob@example.com", "Bob@Example.com"] }],
            }),
        (error) => error instanceof SyncError && error.status === 422,
    );
    assert.throws(
        () =>
            validateCollectionSync({
                upsert: [{ ...base, shared_with: ["owner@example.com"] }],
            }),
        (error) => error instanceof SyncError && error.status === 422,
    );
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

test("deletes a collection by nanoid without an owner email", () => {
    const plan = planCollectionSync({
        upsertItems: [],
        deleteTargets: [{ nanoid: "aaaaaaaaaa", ownerUserId: null }],
        existingCollections: [existingCollection()],
        existingItems: [],
    });

    assert.deepEqual(plan.collectionDeletes, [{ id: 1 }]);
    assert.deepEqual(plan.summary, { created: 0, updated: 0, deleted: 1, itemsAdded: 0, itemsRemoved: 0 });
});

test("keeps the owner check when a nanoid delete target carries an owner email", () => {
    assert.throws(
        () =>
            planCollectionSync({
                upsertItems: [],
                deleteTargets: [{ owner_email: "other@example.com", ownerUserId: "user-2", nanoid: "aaaaaaaaaa" }],
                existingCollections: [existingCollection()],
                existingItems: [],
            }),
        (error) => error instanceof SyncError && error.status === 409,
    );
});

test("ignores an unknown nanoid in the delete list", () => {
    const plan = planCollectionSync({
        upsertItems: [],
        deleteTargets: [{ nanoid: "bbbbbbbbbb", ownerUserId: null }],
        existingCollections: [existingCollection()],
        existingItems: [],
    });

    assert.deepEqual(plan.collectionDeletes, []);
    assert.equal(plan.summary.deleted, 0);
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

test("accepts a body whose classes are not in the utility library", () => {
    const { upsert } = validateCollectionSync({
        upsert: [
            {
                owner_email: "owner@example.com",
                slug: "democratie",
                title: "Démocratie",
                body_html: '<style>@scope (.page-body) { .prose { color: red } }</style><p class="prose">Body</p>',
            },
        ],
    });

    assert.equal(upsert.length, 1);
});

test("rejects a style block that is not wrapped in @scope", () => {
    assert.throws(
        () =>
            validateCollectionSync({
                upsert: [
                    {
                        owner_email: "owner@example.com",
                        slug: "democratie",
                        title: "Démocratie",
                        body_html: "<style>p { color: red }</style><p>Body</p>",
                    },
                ],
            }),
        (error) =>
            error instanceof SyncError &&
            error.status === 422 &&
            /not wrapped in @scope \(\.page-body\)/.test(error.detail),
    );
});

test("accepts a body that uses the contract", () => {
    const { upsert } = validateCollectionSync({
        upsert: [
            {
                owner_email: "owner@example.com",
                slug: "democratie",
                title: "Démocratie",
                body_html: '<section class="mt-8"><article class="border p-3 mt-2 text-teal-700">x</article></section>',
            },
        ],
    });

    assert.equal(upsert.length, 1);
});

test("accepts a body_js", () => {
    const { upsert } = validateCollectionSync({
        upsert: [
            {
                owner_email: "owner@example.com",
                slug: "democratie",
                title: "Démocratie",
                body_js: 'document.querySelector(".page-body").hidden = false;',
            },
        ],
    });

    assert.equal(upsert[0].body_js, 'document.querySelector(".page-body").hidden = false;');
});

test("rejects a body_js over the byte limit", () => {
    assert.throws(
        () =>
            validateCollectionSync({
                upsert: [
                    {
                        owner_email: "owner@example.com",
                        slug: "democratie",
                        title: "Démocratie",
                        body_js: "a".repeat(65537),
                    },
                ],
            }),
        (error) => error instanceof SyncError && error.status === 422 && /body_js/.test(error.detail),
    );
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

test("accepts a delete target identified by nanoid alone", () => {
    const validated = validateCollectionSync({ delete: [{ nanoid: "aaaaaaaaaa" }] });

    assert.deepEqual(validated.delete, [{ nanoid: "aaaaaaaaaa" }]);
});

test("accepts a delete target with an owner email and a nanoid", () => {
    const validated = validateCollectionSync({
        delete: [{ owner_email: "owner@example.com", nanoid: "aaaaaaaaaa" }],
    });

    assert.deepEqual(validated.delete, [{ owner_email: "owner@example.com", nanoid: "aaaaaaaaaa" }]);
});

test("rejects a delete target with a slug and no owner email", () => {
    assert.throws(
        () => validateCollectionSync({ delete: [{ slug: "democratie" }] }),
        (error) =>
            error instanceof SyncError &&
            error.status === 422 &&
            /owner_email is required with slug/.test(error.detail),
    );
});
