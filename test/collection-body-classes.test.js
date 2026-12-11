import assert from "node:assert/strict";
import test from "node:test";

import {
    COLLECTION_BODY_CLASSES,
    COLLECTION_COLOR_NAMES,
    COLLECTION_UTILITY_CLASSES,
    collectionBodyClasses,
    styleDefinedClasses,
    unknownCollectionBodyClasses,
} from "../src/lib/shared/collection-body-classes.js";
import * as cliLibrary from "../packages/cli/src/collection-body-classes.js";

const BODY_WITH_DEFINED_CLASS =
    '<style>@scope (.page-body) { .filter-btn:hover { color: red } }</style><p class="filter-btn">x</p>';
const BODY_WITH_UNDEFINED_CLASS =
    '<style>@scope (.page-body) { .other { color: red } }</style><p class="filter-btn">x</p>';

test("the CLI copy of the utility library matches the application copy", () => {
    assert.deepEqual(cliLibrary.COLLECTION_COLOR_NAMES, COLLECTION_COLOR_NAMES);
    assert.deepEqual(cliLibrary.COLLECTION_UTILITY_CLASSES, COLLECTION_UTILITY_CLASSES);
});

test("the library holds no duplicate class", () => {
    assert.equal(new Set(COLLECTION_UTILITY_CLASSES).size, COLLECTION_UTILITY_CLASSES.length);
});

test("each colour gives six classes", () => {
    for (const name of COLLECTION_COLOR_NAMES) {
        const classes = [
            `text-${name}-700`,
            `bg-${name}-50`,
            `bg-${name}-100`,
            `bg-${name}-600`,
            `border-${name}-200`,
            `border-${name}-600`,
        ];

        for (const className of classes) {
            assert.equal(COLLECTION_BODY_CLASSES.has(className), true, className);
        }
    }
});

test("no class names a collection, an author, a channel or a theme", () => {
    assert.equal(COLLECTION_UTILITY_CLASSES.filter((name) => /^(entry|year|timeline|e-)/.test(name)).length, 0);
});

test("reads class names from double and single quoted attributes", () => {
    const html = `<p class="a b">x</p><div class='c  d'>y</div><span>z</span>`;

    assert.deepEqual([...collectionBodyClasses(html)].sort(), ["a", "b", "c", "d"]);
});

test("ignores a repeated class name", () => {
    assert.deepEqual([...collectionBodyClasses('<p class="mt-2">a</p><p class="mt-2">b</p>')], ["mt-2"]);
});

test("reports unknown classes sorted, and accepts the library", () => {
    assert.deepEqual(unknownCollectionBodyClasses('<p class="mt-2 text-teal-700">ok</p>'), []);
    assert.deepEqual(unknownCollectionBodyClasses('<p class="entry hover:shadow-lg mt-2">x</p>'), [
        "entry",
        "hover:shadow-lg",
    ]);
});

test("reads the class selectors of a style block", () => {
    const html =
        '<style>@scope (.page-body) { .entry-row, .filter-btn:hover { color: red } }</style><p class="mt-2">x</p>';

    // page-body comes from the @scope prelude, not from a class selector.
    assert.deepEqual([...styleDefinedClasses(html)].sort(), ["entry-row", "filter-btn", "page-body"]);
});

test("accepts a class defined in the scoped style block", () => {
    assert.deepEqual(unknownCollectionBodyClasses(BODY_WITH_DEFINED_CLASS), []);
    assert.deepEqual(unknownCollectionBodyClasses(BODY_WITH_UNDEFINED_CLASS), ["filter-btn"]);
});

test("the CLI copy reads the style block like the application copy", () => {
    for (const html of [BODY_WITH_DEFINED_CLASS, BODY_WITH_UNDEFINED_CLASS]) {
        assert.deepEqual(cliLibrary.unknownCollectionBodyClasses(html), unknownCollectionBodyClasses(html));
    }
});
