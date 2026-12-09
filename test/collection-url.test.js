import assert from "node:assert/strict";
import test from "node:test";

import {
    CollectionReferenceError,
    collectionReferenceFromArgs,
    collectionUrl,
    parseCollectionUrl,
} from "../src/lib/server/mcp/collection-url.js";

test("parses an absolute, relative or trailing-slash collection URL", () => {
    assert.deepEqual(parseCollectionUrl("https://example.test/collections/qxesx9aloa/democratie/"), {
        nanoid: "qxesx9aloa",
        slug: "democratie",
    });
    assert.deepEqual(parseCollectionUrl("/collections/qxesx9aloa/democratie"), {
        nanoid: "qxesx9aloa",
        slug: "democratie",
    });
    assert.deepEqual(parseCollectionUrl("/collections/qxesx9aloa/?from=search"), {
        nanoid: "qxesx9aloa",
        slug: null,
    });
});

test("refuses a URL that is not a collection path", () => {
    assert.equal(parseCollectionUrl("https://example.test/documents/qxesx9aloa/"), null);
    assert.equal(parseCollectionUrl("/collections/not-a-nanoid/"), null);
    assert.equal(parseCollectionUrl(""), null);
});

test("reads at most one collection reference from the arguments", () => {
    assert.deepEqual(collectionReferenceFromArgs({ collection_nanoid: "qxesx9aloa" }), {
        type: "nanoid",
        value: "qxesx9aloa",
    });
    assert.equal(collectionReferenceFromArgs({}), null);
    assert.throws(
        () =>
            collectionReferenceFromArgs({
                collection_nanoid: "qxesx9aloa",
                collection_slug: "democratie",
            }),
        (error) => error instanceof CollectionReferenceError,
    );
});

test("builds the canonical collection URL", () => {
    assert.equal(
        collectionUrl("https://example.test/", { nanoid: "qxesx9aloa", slug: "democratie" }),
        "https://example.test/collections/qxesx9aloa/democratie/",
    );
    assert.equal(collectionUrl(null, { nanoid: "qxesx9aloa", slug: "democratie" }), null);
});
