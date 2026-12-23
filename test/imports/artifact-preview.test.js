import assert from "node:assert/strict";
import test from "node:test";

import { buildArtifactPreview, MAX_ARTIFACT_PREVIEW_BYTES } from "../../src/lib/server/imports/artifact-preview.js";

test("formats valid JSON for reading", () => {
    const preview = buildArtifactPreview({
        bytes: Buffer.from('{"title":"Livre","count":2}'),
        previewKind: "json",
    });

    assert.deepEqual(preview, {
        content: '{\n  "title": "Livre",\n  "count": 2\n}',
        issue: null,
        jsonInvalid: false,
    });
});

test("keeps invalid JSON visible with a flag", () => {
    const preview = buildArtifactPreview({ bytes: Buffer.from("{invalid"), previewKind: "json" });

    assert.deepEqual(preview, { content: "{invalid", issue: null, jsonInvalid: true });
});

test("keeps YAML content as written", () => {
    const content = "# commentaire\nslug: livre\n";
    const preview = buildArtifactPreview({ bytes: Buffer.from(content), previewKind: "yaml" });

    assert.deepEqual(preview, { content, issue: null, jsonInvalid: false });
});

test("removes a UTF-8 BOM and reports invalid UTF-8", () => {
    assert.equal(
        buildArtifactPreview({ bytes: Buffer.from("\uFEFFslug: livre"), previewKind: "yaml" }).content,
        "slug: livre",
    );
    assert.deepEqual(buildArtifactPreview({ bytes: Buffer.from([0xff, 0xfe]), previewKind: "yaml" }), {
        content: null,
        issue: "invalid_utf8",
        jsonInvalid: false,
    });
});

test("sets a one mebibyte preview limit", () => {
    assert.equal(MAX_ARTIFACT_PREVIEW_BYTES, 1024 * 1024);
});
