import assert from "node:assert/strict";
import test from "node:test";

import { formatImportDocument, shouldContinueWatching } from "../src/beta-import-show.js";

function importDocument(overrides = {}) {
    return {
        import: {
            id: "42",
            state: "running",
            title: "A Book",
            source_file_name: "book.epub",
            source_byte_size: 1200,
            source_sha256: `sha256:${"a".repeat(64)}`,
            root_nanoid: "aaaaaaaaaa",
            root_slug: "aaaaaaaaaa-a-book",
            pause_at_stage: null,
            slug_conflict_root_nanoid: null,
            last_error: null,
            ...overrides.import,
        },
        stages: overrides.stages ?? [
            {
                stage: "metadata",
                position: 1,
                state: "succeeded",
                result: { artifacts: ["config.yaml", "toc.raw.yaml"] },
            },
            { stage: "toc_review", position: 2, state: "pending", result: {}, error: null },
        ],
        cost: overrides.cost ?? { total_usd: 0.0031, has_unknown_amount: false },
        has_active_job: overrides.has_active_job ?? true,
    };
}

test("formats the import, stages, artifacts and cost", () => {
    const text = formatImportDocument(importDocument());

    assert.match(text, /Import #42 · running · A Book/);
    assert.match(text, /\[succeeded\] metadata \(1\) · artifacts: config\.yaml, toc\.raw\.yaml/);
    assert.match(text, /\[pending\] toc_review \(2\)/);
    assert.match(text, /cost: \$0\.003100/);
});

test("shows pause requests, slug conflicts and errors", () => {
    const text = formatImportDocument(
        importDocument({
            import: {
                pause_at_stage: "embeddings",
                slug_conflict_root_nanoid: "bbbbbbbbbb",
                last_error: "boom",
            },
        }),
    );

    assert.match(text, /pause requested before: embeddings/);
    assert.match(text, /slug conflict with root: bbbbbbbbbb/);
    assert.match(text, /last error: boom/);
});

test("keeps watching only an active import with an active job", () => {
    assert.equal(shouldContinueWatching(importDocument()), true);
    assert.equal(shouldContinueWatching(importDocument({ import: { state: "pending" } })), true);
    assert.equal(shouldContinueWatching(importDocument({ has_active_job: false })), false);
    assert.equal(shouldContinueWatching(importDocument({ import: { state: "paused" } })), false);
    assert.equal(shouldContinueWatching(importDocument({ import: { state: "waiting_confirmation" } })), false);
    assert.equal(shouldContinueWatching(importDocument({ import: { state: "succeeded" } })), false);
    assert.equal(shouldContinueWatching(importDocument({ import: { state: "failed" } })), false);
});
