import assert from "node:assert/strict";
import test from "node:test";

import { buildItemIndex, resolveCollectionItems } from "../src/lib/server/collection-items.js";

const rows = [
    { slug: "science-4-all/2017-04-17_le-principe-fondamental-de-la-politique", nanoid: "aaaaaaaaaa" },
    { slug: "mr-phi/2022-07-01_avorter", nanoid: "bbbbbbbbbb" },
];

const index = buildItemIndex(rows);

test("resolves a node slug to its nanoid", () => {
    assert.deepEqual(resolveCollectionItems(["mr-phi/2022-07-01_avorter"], index), {
        nanoids: ["bbbbbbbbbb"],
        unknown: [],
        duplicates: [],
    });
});

test("resolves a node nanoid to itself", () => {
    assert.deepEqual(resolveCollectionItems(["aaaaaaaaaa"], index), {
        nanoids: ["aaaaaaaaaa"],
        unknown: [],
        duplicates: [],
    });
});

test("reads a bare value as a nanoid before a slug", () => {
    const ambiguous = buildItemIndex([
        { slug: "democratie", nanoid: "zzzzzzzzzz" },
        { slug: "x", nanoid: "democratie" },
    ]);

    assert.deepEqual(resolveCollectionItems(["democratie"], ambiguous).nanoids, ["democratie"]);
});

test("reports an unknown reference", () => {
    assert.deepEqual(resolveCollectionItems(["democratie", "nope"], index), {
        nanoids: [],
        unknown: ["democratie", "nope"],
        duplicates: [],
    });
});

test("reports two references that resolve to the same node", () => {
    assert.deepEqual(resolveCollectionItems(["aaaaaaaaaa", rows[0].slug], index), {
        nanoids: ["aaaaaaaaaa"],
        unknown: [],
        duplicates: [["aaaaaaaaaa", rows[0].slug]],
    });
});

test("keeps a repeated reference once without calling it a duplicate", () => {
    assert.deepEqual(resolveCollectionItems(["aaaaaaaaaa", "aaaaaaaaaa"], index), {
        nanoids: ["aaaaaaaaaa"],
        unknown: [],
        duplicates: [],
    });
});
