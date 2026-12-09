import assert from "node:assert/strict";
import test from "node:test";

import {
    COLLECTION_BODY_CLASSES,
    COLLECTION_CHANNEL_CLASSES,
    COLLECTION_STRUCTURE_CLASSES,
    COLLECTION_THEME_CLASSES,
    COLLECTION_UTILITY_CLASSES,
    collectionBodyClasses,
    unknownCollectionBodyClasses,
} from "../src/lib/shared/collection-body-classes.js";
import * as cliContract from "../packages/cli/src/collection-body-classes.js";

test("the CLI copy of the class contract matches the application copy", () => {
    assert.deepEqual(cliContract.COLLECTION_STRUCTURE_CLASSES, COLLECTION_STRUCTURE_CLASSES);
    assert.deepEqual(cliContract.COLLECTION_THEME_CLASSES, COLLECTION_THEME_CLASSES);
    assert.deepEqual(cliContract.COLLECTION_CHANNEL_CLASSES, COLLECTION_CHANNEL_CLASSES);
    assert.deepEqual(cliContract.COLLECTION_UTILITY_CLASSES, COLLECTION_UTILITY_CLASSES);
});

test("reads class names from double and single quoted attributes", () => {
    const html = `<p class="a b">x</p><div class='c  d'>y</div><span>z</span>`;

    assert.deepEqual([...collectionBodyClasses(html)].sort(), ["a", "b", "c", "d"]);
});

test("ignores a repeated class name", () => {
    assert.deepEqual([...collectionBodyClasses('<p class="entry">a</p><p class="entry">b</p>')], ["entry"]);
});

test("reports unknown classes sorted, and accepts the contract", () => {
    assert.deepEqual(unknownCollectionBodyClasses('<p class="mt-2 year-group">ok</p>'), []);
    assert.deepEqual(unknownCollectionBodyClasses('<p class="hover:shadow-lg mt-2 kbd">x</p>'), [
        "hover:shadow-lg",
        "kbd",
    ]);
});

test("every structure class is allowed", () => {
    for (const name of COLLECTION_STRUCTURE_CLASSES) {
        assert.equal(COLLECTION_BODY_CLASSES.has(name), true, name);
    }
});
