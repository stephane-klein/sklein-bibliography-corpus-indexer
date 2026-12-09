import assert from "node:assert/strict";
import test from "node:test";

import { assertNoSelfReference, parseDerivative, sortDocumentsByDependency } from "../src/derivative.js";

test("treats a missing derivative block as a source node", () => {
    assert.deepEqual(parseDerivative({}), { kind: null, variant: null, sources: [] });
});

test("parses a derivative with a slug and a nanoid source", () => {
    const derivative = parseDerivative({
        derivative: {
            kind: "summary",
            variant: "executive",
            sources: [{ slug: "mr-phi/source" }, { nanoid: "a1b2c3d4e5", role: "compared" }],
        },
    });

    assert.deepEqual(derivative, {
        kind: "summary",
        variant: "executive",
        sources: [
            { slug: "mr-phi/source", role: "primary" },
            { nanoid: "a1b2c3d4e5", role: "compared" },
        ],
    });
});

test("rejects an invalid derivative block", () => {
    assert.throws(() => parseDerivative({ derivative: [] }), /derivative must be an object/);
    assert.throws(() => parseDerivative({ derivative: { kind: "unknown" } }), /derivative.kind/);
    assert.throws(() => parseDerivative({ derivative: { kind: "summary", sources: [] } }), /at least one source/);
    assert.throws(
        () => parseDerivative({ derivative: { kind: "summary", sources: [{ slug: "a", nanoid: "a1b2c3d4e5" }] } }),
        /exactly one of slug or nanoid/,
    );
    assert.throws(
        () => parseDerivative({ derivative: { kind: "summary", sources: [{}] } }),
        /exactly one of slug or nanoid/,
    );
    assert.throws(
        () => parseDerivative({ derivative: { kind: "summary", sources: [{ nanoid: "short" }] } }),
        /nanoid is invalid/,
    );
    assert.throws(
        () => parseDerivative({ derivative: { kind: "summary", sources: [{ slug: "a", role: "owner" }] } }),
        /role/,
    );
    assert.throws(
        () => parseDerivative({ derivative: { kind: "summary", sources: [{ slug: "a" }, { slug: "a" }] } }),
        /duplicate source/,
    );
});

test("rejects a source that points to the node itself", () => {
    const derivative = parseDerivative({
        derivative: { kind: "summary", sources: [{ slug: "derived/foo" }] },
    });

    assert.throws(() => assertNoSelfReference(derivative, { slug: "derived/foo" }), /cannot be its own source/);
    assert.doesNotThrow(() => assertNoSelfReference(derivative, { slug: "derived/bar" }));
});

test("rejects a source that reuses the node's own nanoid", () => {
    const derivative = parseDerivative({
        derivative: { kind: "summary", sources: [{ nanoid: "a1b2c3d4e5" }] },
    });

    assert.throws(
        () => assertNoSelfReference(derivative, { slug: "derived/foo", nanoid: "a1b2c3d4e5" }),
        /cannot be its own source/,
    );
    assert.doesNotThrow(() => assertNoSelfReference(derivative, { slug: "derived/foo", nanoid: "zzzzzzzzzz" }));
});

test("sorts source documents before their derivatives", () => {
    const source = { slug: "source", derivative: { kind: null, sources: [] } };
    const summary = { slug: "summary", derivative: { kind: "summary", sources: [{ slug: "source" }] } };
    const nested = { slug: "nested", derivative: { kind: "summary", sources: [{ slug: "summary" }] } };

    assert.deepEqual(
        sortDocumentsByDependency([nested, summary, source]).map((document) => document.slug),
        ["source", "summary", "nested"],
    );
});

test("rejects a cycle", () => {
    const first = { slug: "first", derivative: { kind: "summary", sources: [{ slug: "second" }] } };
    const second = { slug: "second", derivative: { kind: "summary", sources: [{ slug: "first" }] } };

    assert.throws(() => sortDocumentsByDependency([first, second]), /derivative source cycle/);
});
