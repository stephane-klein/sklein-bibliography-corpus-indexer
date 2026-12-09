import assert from "node:assert/strict";
import test from "node:test";
import { safeParse } from "valibot";

import { contentNodeUpsertSchema } from "../src/lib/server/api-schemas/content-node.js";

const baseNode = {
    slug: "derived/foo",
    title: "Summary",
    content: "body",
    markdown_source_file: "derived/foo.md",
    markdown_source_file_hash: `sha256:${"a".repeat(64)}`,
};

function parse(overrides) {
    return safeParse(contentNodeUpsertSchema, { ...baseNode, ...overrides });
}

test("accepts a source node without derivative fields", () => {
    assert.equal(parse({}).success, true);
});

test("accepts an optional nanoid", () => {
    assert.equal(parse({ nanoid: "a1b2c3d4e5" }).success, true);
    assert.equal(parse({ nanoid: null }).success, true);
    assert.equal(parse({ nanoid: undefined }).success, true);
});

test("rejects a malformed nanoid", () => {
    assert.equal(parse({ nanoid: "A1B2C3D4E5" }).success, false);
    assert.equal(parse({ nanoid: "a1b2c3d4e" }).success, false);
    assert.equal(parse({ nanoid: "a1b2c3d4e56" }).success, false);
    assert.equal(parse({ nanoid: 123 }).success, false);
});

test("accepts a file-backed derivative with sources", () => {
    assert.equal(
        parse({
            derivative_kind: "summary",
            derivative_variant: "executive",
            sources: [{ slug: "source" }],
        }).success,
        true,
    );
});

test("accepts a derivative with a body and no Markdown file", () => {
    assert.equal(
        parse({
            markdown_source_file: null,
            markdown_source_file_hash: null,
            derivative_kind: "summary",
            sources: [{ nanoid: "a1b2c3d4e5", role: "compared" }],
        }).success,
        true,
    );
});

test("rejects a derivative without sources", () => {
    assert.equal(parse({ derivative_kind: "summary", sources: [] }).success, false);
});

test("rejects sources without a derivative kind", () => {
    assert.equal(parse({ sources: [{ slug: "source" }] }).success, false);
});

test("rejects a variant without a derivative kind", () => {
    assert.equal(parse({ derivative_variant: "executive" }).success, false);
});

test("rejects a source with both a slug and a nanoid", () => {
    assert.equal(
        parse({
            derivative_kind: "summary",
            sources: [{ slug: "source", nanoid: "a1b2c3d4e5" }],
        }).success,
        false,
    );
});

test("rejects a source with neither a slug nor a nanoid", () => {
    assert.equal(parse({ derivative_kind: "summary", sources: [{}] }).success, false);
});

test("rejects duplicate sources", () => {
    assert.equal(
        parse({
            derivative_kind: "summary",
            sources: [{ slug: "source" }, { slug: "source" }],
        }).success,
        false,
    );
});

test("rejects a node that is its own source", () => {
    assert.equal(
        parse({
            derivative_kind: "summary",
            sources: [{ slug: "derived/foo" }],
        }).success,
        false,
    );
});

test("rejects a file-backed derivative without a hash", () => {
    assert.equal(
        parse({
            markdown_source_file_hash: null,
            derivative_kind: "summary",
            sources: [{ slug: "source" }],
        }).success,
        false,
    );
});

test("accepts a positive video duration", () => {
    assert.equal(parse({ video_duration_seconds: 964 }).success, true);
    assert.equal(parse({ video_duration_seconds: null }).success, true);
});

test("rejects a non-positive video duration", () => {
    assert.equal(parse({ video_duration_seconds: 0 }).success, false);
    assert.equal(parse({ video_duration_seconds: -5 }).success, false);
    assert.equal(parse({ video_duration_seconds: 1.5 }).success, false);
});
