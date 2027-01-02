import assert from "node:assert/strict";
import test from "node:test";

import { formatImportDocument, shouldContinueWatching, watchImport } from "../src/beta-import-show.js";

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
                result: { artifacts: ["config.yaml", "openlibrary.json"] },
            },
            { stage: "markdown", position: 2, state: "pending", result: {}, error: null },
        ],
        cost: overrides.cost ?? { total_usd: 0.0031, has_unknown_amount: false },
        has_active_job: overrides.has_active_job ?? true,
    };
}

test("formats the import, stages, artifacts and cost", () => {
    const text = formatImportDocument(importDocument());

    assert.match(text, /Import #42 · running · A Book/);
    assert.match(text, /\[succeeded\] metadata \(1\) · artifacts: config\.yaml, openlibrary\.json/);
    assert.match(text, /\[pending\] markdown \(2\)/);
    assert.match(text, /cost: \$0\.003100/);
});

test("shows the URL of a video and the authors to confirm", () => {
    const text = formatImportDocument(
        importDocument({
            import: {
                title: null,
                source_file_name: null,
                source_byte_size: null,
                source_url: "https://www.youtube.com/watch?v=ZKiqvj-qrK8",
                authors_confirmation_required: true,
            },
        }),
    );

    assert.match(text, /^Import #42 · running · https:\/\/www\.youtube\.com\/watch\?v=ZKiqvj-qrK8$/m);
    assert.match(text, /^source: https:\/\/www\.youtube\.com\/watch\?v=ZKiqvj-qrK8 · sha256:/m);
    assert.match(text, /authors to confirm in the web interface/);
});

test("shows pause requests, slug conflicts, test limits and errors", () => {
    const text = formatImportDocument(
        importDocument({
            import: {
                pause_at_stage: "embeddings",
                max_documents: 4,
                max_chunks_per_document: 2,
                slug_conflict_root_nanoid: "bbbbbbbbbb",
                last_error: "boom",
            },
        }),
    );

    assert.match(text, /pause requested before: embeddings/);
    assert.match(text, /partial import: max 4 content documents · max 2 chunks per document/);
    assert.match(text, /slug conflict with root: bbbbbbbbbb/);
    assert.match(text, /last error: boom/);
});

test("shows cancelled imports and skipped stage reasons", () => {
    const document = importDocument({
        import: { state: "cancelled" },
        stages: [
            { stage: "metadata", position: 1, state: "skipped", result: { reason: "import_cancelled" } },
            { stage: "markdown", position: 2, state: "pending", result: {} },
        ],
        has_active_job: false,
    });
    const text = formatImportDocument(document);

    assert.match(text, /Import #42 · cancelled · A Book/);
    assert.match(text, /\[skipped\] metadata \(1\)/);
    assert.equal(shouldContinueWatching(document), false);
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

function fakeApi(sequence) {
    const calls = [];

    return {
        calls,
        async get(path) {
            calls.push(path);

            return sequence[Math.min(calls.length - 1, sequence.length - 1)];
        },
    };
}

function importStages(metadataState, markdownState) {
    return [
        {
            stage: "metadata",
            position: 1,
            state: metadataState,
            result: metadataState === "succeeded" ? { artifacts: ["config.yaml", "openlibrary.json"] } : {},
            error: null,
        },
        {
            stage: "markdown",
            position: 2,
            state: markdownState,
            result: {},
            error: null,
        },
    ];
}

test("watches an import until it succeeds", async () => {
    const api = fakeApi([
        importDocument({
            import: { state: "running" },
            stages: importStages("running", "pending"),
            has_active_job: true,
        }),
        importDocument({
            import: { state: "running" },
            stages: importStages("succeeded", "running"),
            has_active_job: true,
        }),
        importDocument({
            import: { state: "succeeded" },
            stages: importStages("succeeded", "succeeded"),
            has_active_job: false,
        }),
    ]);

    const result = await watchImport({
        api,
        importId: "42",
        pollIntervalMs: 1,
        listrOptions: { renderer: "silent" },
    });

    assert.equal(result.import.state, "succeeded");
    assert.deepEqual(api.calls, ["/api/v1/admin/imports/42", "/api/v1/admin/imports/42", "/api/v1/admin/imports/42"]);
});

test("stops watching when the import is paused", async () => {
    const api = fakeApi([
        importDocument({
            import: { state: "running" },
            stages: importStages("pending", "pending"),
            has_active_job: true,
        }),
        importDocument({
            import: { state: "paused" },
            stages: importStages("pending", "pending"),
            has_active_job: false,
        }),
    ]);

    const result = await watchImport({
        api,
        importId: "42",
        pollIntervalMs: 1,
        listrOptions: { renderer: "silent" },
    });

    assert.equal(result.import.state, "paused");
    assert.equal(api.calls.length, 2);
});

test("returns the final document when the watched stage fails", async () => {
    const failedStage = importStages("failed", "pending");
    failedStage[0].error = "boom";
    const api = fakeApi([
        importDocument({
            import: { state: "failed" },
            stages: failedStage,
            has_active_job: false,
        }),
    ]);

    const result = await watchImport({
        api,
        importId: "42",
        pollIntervalMs: 1,
        listrOptions: { renderer: "silent" },
    });

    assert.equal(result.import.state, "failed");
    assert.equal(api.calls.length, 1);
});

test("propagates polling errors while watching", async () => {
    let calls = 0;
    const api = {
        async get() {
            calls += 1;

            if (calls === 1) {
                return importDocument({
                    import: { state: "running" },
                    stages: importStages("running", "pending"),
                    has_active_job: true,
                });
            }

            throw new Error("network down");
        },
    };

    await assert.rejects(
        () =>
            watchImport({
                api,
                importId: "42",
                pollIntervalMs: 1,
                listrOptions: { renderer: "silent" },
            }),
        /network down/,
    );
});
