import assert from "node:assert/strict";
import test from "node:test";

import { resolveArtifactBaseKey, validateArtifactRelativePath } from "../../src/lib/server/imports/artifacts.js";
import { formatUsd } from "../../src/lib/shared/format-usd.js";
import { importArtifactUrl } from "../../src/lib/shared/import-artifacts.js";
import { GET as artifactGet } from "../../src/routes/(private)/admin/imports/[id]/artifacts/[stage]/[...path]/+server.js";

test("builds authenticated artifact links from stage result names", () => {
    assert.equal(
        importArtifactUrl({ importId: "42", stage: "metadata", artifact: "config.yaml" }),
        "/admin/imports/42/artifacts/metadata/config.yaml",
    );
    assert.equal(
        importArtifactUrl({ importId: "42", stage: "chunks", artifact: "markdown/" }),
        "/admin/imports/42/artifacts/chunks/markdown",
    );
    assert.equal(
        importArtifactUrl({ importId: "42", stage: "index", artifact: "books/abc-book/" }),
        "/admin/imports/42/artifacts/index/books/abc-book",
    );
    assert.equal(importArtifactUrl({ importId: "42", stage: "index", artifact: "" }), null);
});

test("validates artifact paths and resolves stage cache or final book keys", () => {
    assert.deepEqual(validateArtifactRelativePath("markdown/12-charts.md"), ["markdown", "12-charts.md"]);
    assert.equal(validateArtifactRelativePath("../config.yaml"), null);
    assert.equal(validateArtifactRelativePath("markdown//file.md"), null);
    assert.equal(validateArtifactRelativePath("markdown\\file.md"), null);

    const prefix = "cache/abc/markdown/def/";

    assert.deepEqual(
        resolveArtifactBaseKey({
            stage: "metadata",
            artifactPrefix: "cache/abc/metadata/def/",
            rootSlug: "abc-book",
            relativePath: "config.yaml",
        }),
        { baseKey: "cache/abc/metadata/def/config.yaml", target: "cache" },
    );
    assert.deepEqual(
        resolveArtifactBaseKey({
            stage: "markdown",
            artifactPrefix: prefix,
            rootSlug: "abc-book",
            relativePath: "markdown/12-charts.md",
        }),
        { baseKey: `${prefix}markdown/12-charts.md`, target: "cache" },
    );
    assert.deepEqual(
        resolveArtifactBaseKey({
            stage: "index",
            artifactPrefix: "cache/abc/index/def/",
            rootSlug: "abc-book",
            relativePath: "books/abc-book",
        }),
        { baseKey: "books/abc-book", target: "final" },
    );
    assert.deepEqual(
        resolveArtifactBaseKey({
            stage: "index",
            artifactPrefix: "cache/abc/index/def/",
            rootSlug: "abc-book",
            relativePath: "books/abc-book/markdown/toc.yaml",
        }),
        { baseKey: "books/abc-book/markdown/toc.yaml", target: "final" },
    );
    assert.equal(
        resolveArtifactBaseKey({
            stage: "index",
            artifactPrefix: "cache/abc/index/def/",
            rootSlug: "abc-book",
            relativePath: "books/other-book/config.yaml",
        }),
        null,
    );
    assert.equal(
        resolveArtifactBaseKey({
            stage: "metadata",
            artifactPrefix: null,
            rootSlug: "abc-book",
            relativePath: "config.yaml",
        }),
        null,
    );
});

test("formats costs in USD", () => {
    assert.equal(formatUsd(0), "$0");
    assert.equal(formatUsd(0.00006), "$0.000060");
    assert.equal(formatUsd(0.0000004), "< $0.000001");
    assert.equal(formatUsd(null), "—");
});

test("the artifact download route requires an administrator session", async () => {
    const request = new Request("http://localhost/admin/imports/42/artifacts/metadata/config.yaml");

    const anonymous = await artifactGet({
        locals: {},
        params: { id: "42", stage: "metadata", path: "config.yaml" },
        request,
    });
    assert.equal(anonymous.status, 401);

    const nonAdmin = await artifactGet({
        locals: { user: { id: "user-1", is_admin: false } },
        params: { id: "42", stage: "metadata", path: "config.yaml" },
        request,
    });
    assert.equal(nonAdmin.status, 403);
});
