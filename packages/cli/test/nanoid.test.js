import assert from "node:assert/strict";
import test from "node:test";

import { assertUniqueNanoids, generateNanoid, normalizeNanoid, parseNanoid } from "../src/nanoid.js";

test("normalizeNanoid keeps a 10-character lowercase base36 value", () => {
    assert.equal(normalizeNanoid("a1b2c3d4e5"), "a1b2c3d4e5");
    assert.equal(normalizeNanoid("0123456789"), "0123456789");
});

test("normalizeNanoid rejects anything else", () => {
    assert.equal(normalizeNanoid("A1B2C3D4E5"), null);
    assert.equal(normalizeNanoid("a1b2c3d4e"), null);
    assert.equal(normalizeNanoid("a1b2c3d4e56"), null);
    assert.equal(normalizeNanoid("a1b2c3d4e-"), null);
    assert.equal(normalizeNanoid(""), null);
    assert.equal(normalizeNanoid(42), null);
    assert.equal(normalizeNanoid(null), null);
});

test("generateNanoid produces distinct values in the nanoid alphabet", () => {
    const values = Array.from({ length: 1000 }, () => generateNanoid());

    assert.equal(
        values.every((value) => normalizeNanoid(value) === value),
        true,
    );
    assert.equal(new Set(values).size, values.length);
});

test("parseNanoid treats a missing value as absent", () => {
    assert.equal(parseNanoid(undefined, "doc.md"), null);
    assert.equal(parseNanoid(null, "doc.md"), null);
});

test("parseNanoid returns a valid value and names the source on an invalid one", () => {
    assert.equal(parseNanoid("a1b2c3d4e5", "doc.md"), "a1b2c3d4e5");
    assert.throws(() => parseNanoid("short", "books/x/markdown/01.md"), /books\/x\/markdown\/01\.md: nanoid/);
});

test("assertUniqueNanoids ignores sources without a nanoid", () => {
    const registry = assertUniqueNanoids([
        { nanoid: null, source: "a.md" },
        { nanoid: "a1b2c3d4e5", source: "b.md" },
        { nanoid: undefined, source: "c.md" },
    ]);

    assert.deepEqual([...registry], [["a1b2c3d4e5", "b.md"]]);
});

test("assertUniqueNanoids refuses a duplicate and names both sources", () => {
    assert.throws(
        () =>
            assertUniqueNanoids([
                { nanoid: "a1b2c3d4e5", source: "first.md" },
                { nanoid: "a1b2c3d4e5", source: "second.md" },
            ]),
        /duplicate nanoid a1b2c3d4e5 in first\.md and second\.md/,
    );
});

test("assertUniqueNanoids sees the nanoids of an earlier call through the registry", () => {
    const registry = assertUniqueNanoids([{ nanoid: "a1b2c3d4e5", source: "book-one.md" }]);

    assert.throws(
        () => assertUniqueNanoids([{ nanoid: "a1b2c3d4e5", source: "book-two.md" }], registry),
        /book-one\.md and book-two\.md/,
    );
});
