import assert from "node:assert/strict";
import test from "node:test";

import { SyncError, planContentNodeIdentities } from "../src/lib/server/content-node-sync.js";

function item(overrides) {
    return { slug: "doc", nanoid: null, markdown_source_file: "doc.md", ...overrides };
}

function row(overrides) {
    return { id: 1, slug: "doc", nanoid: "aaaaaaaaaa", markdown_source_file: "doc.md", ...overrides };
}

test("keeps the nanoid of an existing node when the source does not declare one", () => {
    const existing = row({});
    const plan = planContentNodeIdentities({ items: [item({})], existingRows: [existing] });

    assert.deepEqual(plan.get("doc"), { existing, nanoid: "aaaaaaaaaa" });
});

test("lets the database generate a nanoid for a new source without one", () => {
    const plan = planContentNodeIdentities({ items: [item({})], existingRows: [] });

    assert.deepEqual(plan.get("doc"), { existing: null, nanoid: null });
});

test("stores the nanoid declared by a new source", () => {
    const plan = planContentNodeIdentities({ items: [item({ nanoid: "b1b2b3b4b5" })], existingRows: [] });

    assert.deepEqual(plan.get("doc"), { existing: null, nanoid: "b1b2b3b4b5" });
});

test("updates the nanoid of an existing node when the source changes it", () => {
    const existing = row({});
    const plan = planContentNodeIdentities({ items: [item({ nanoid: "b1b2b3b4b5" })], existingRows: [existing] });

    assert.deepEqual(plan.get("doc"), { existing, nanoid: "b1b2b3b4b5" });
});

test("finds an existing node by nanoid when its slug and path changed", () => {
    const existing = row({ slug: "old", markdown_source_file: "old.md" });
    const plan = planContentNodeIdentities({
        items: [item({ slug: "new", markdown_source_file: "new.md", nanoid: "aaaaaaaaaa" })],
        existingRows: [existing],
    });

    assert.deepEqual(plan.get("new"), { existing, nanoid: "aaaaaaaaaa" });
});

test("rejects two upsert items that declare the same nanoid", () => {
    assert.throws(
        () =>
            planContentNodeIdentities({
                items: [item({ slug: "first", nanoid: "a1b2c3d4e5" }), item({ slug: "second", nanoid: "a1b2c3d4e5" })],
                existingRows: [],
            }),
        (error) =>
            error instanceof SyncError &&
            error.status === 422 &&
            error.detail === "duplicate nanoid in upsert: a1b2c3d4e5 (first and second)",
    );
});

test("rejects a slug and a path that name different nodes", () => {
    const existingRows = [
        row({ id: 1, slug: "a", markdown_source_file: "a.md", nanoid: "1111111111" }),
        row({ id: 2, slug: "b", markdown_source_file: "b.md", nanoid: "2222222222" }),
    ];

    assert.throws(
        () =>
            planContentNodeIdentities({
                items: [item({ slug: "a", markdown_source_file: "b.md" })],
                existingRows,
            }),
        (error) => error instanceof SyncError && error.status === 409,
    );
});

test("rejects a slug and a nanoid that name different nodes", () => {
    const existingRows = [
        row({ id: 1, slug: "a", markdown_source_file: "a.md", nanoid: "1111111111" }),
        row({ id: 2, slug: "b", markdown_source_file: "b.md", nanoid: "2222222222" }),
    ];

    assert.throws(
        () =>
            planContentNodeIdentities({
                items: [item({ slug: "a", markdown_source_file: null, nanoid: "2222222222" })],
                existingRows,
            }),
        (error) => error instanceof SyncError && error.status === 409,
    );
});

test("rejects two upsert items that target the same node", () => {
    const existing = row({ slug: "a", markdown_source_file: "a.md", nanoid: "1111111111" });

    assert.throws(
        () =>
            planContentNodeIdentities({
                items: [
                    item({ slug: "a", markdown_source_file: "a.md" }),
                    item({ slug: "renamed", markdown_source_file: null, nanoid: "1111111111" }),
                ],
                existingRows: [existing],
            }),
        (error) =>
            error instanceof SyncError &&
            error.status === 422 &&
            /two upsert items target the same node: a/.test(error.detail),
    );
});
