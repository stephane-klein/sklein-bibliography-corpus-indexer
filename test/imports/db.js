import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { generateId } from "../../src/lib/server/auth/index.js";
import { generateNanoid } from "../../src/lib/server/imports/nanoid.js";

const MIGRATION_00070_SQL = readFileSync(
    new URL("../../sqls/migrations/00070_remove_toc_review_and_markdown_clean.sql", import.meta.url),
    "utf8",
);

const hasDatabase = Boolean(process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL);
const { sql } = hasDatabase ? await import("../../src/lib/server/pg.js") : { sql: null };
const { findSlugConflictRootNanoid } = hasDatabase
    ? await import("../../src/lib/server/imports/slug-conflict.js")
    : { findSlugConflictRootNanoid: null };
const { findPublishedRootSlug } = hasDatabase
    ? await import("../../src/lib/server/imports/metadata-stage.js")
    : { findPublishedRootSlug: null };
const { buildNodeSyncBody } = hasDatabase
    ? await import("../../src/lib/server/imports/index-stage.js")
    : { buildNodeSyncBody: null };
const { buildImportConfig, resolveRootSlugs } = hasDatabase
    ? await import("../../src/lib/server/imports/metadata.js")
    : { buildImportConfig: null, resolveRootSlugs: null };
const nodeSync = hasDatabase
    ? await import("../../src/lib/server/content-node-sync-request.js")
    : { syncContentNodes: null, validateContentNodeSyncRequest: null };
const { recordCostEntry } = hasDatabase ? await import("../../src/lib/server/costs.js") : { recordCostEntry: null };
const chunkSync = hasDatabase
    ? await import("../../src/lib/server/content-chunk-sync-request.js")
    : { syncContentChunks: null, validateContentChunkSyncRequest: null };

class Rollback extends Error {}

async function withRollback(callback) {
    if (!hasDatabase) return;

    try {
        await sql.begin(async (tx) => {
            await callback(tx);
            throw new Rollback();
        });
    } catch (error) {
        if (!(error instanceof Rollback)) throw error;
    }
}

function sourceSha(seed) {
    return `sha256:${createHash("sha256").update(seed).digest("hex")}`;
}

async function createUser(tx, label) {
    const userId = generateId();

    await tx`
        INSERT INTO users (id, email, display_name)
        VALUES (${userId}, ${`${userId}-${label}@example.com`}, 'Import Tester')
    `;

    return userId;
}

async function createImport(
    tx,
    { ownerUserId, sha, pauseAt = null, requestedAt = null, maxDocuments = null, maxChunksPerDocument = null },
) {
    const [sequence] = await tx`SELECT nextval(pg_get_serial_sequence('imports', 'id'))::text AS id`;
    const [row] = await tx.unsafe(
        `SELECT create_import_with_stages(
            _import_id => $1::bigint,
            _owner_user_id => $2::text,
            _source_file_name => $3::text,
            _source_content_type => $4::text,
            _source_byte_size => $5::bigint,
            _source_sha256 => $6::text,
            _source_object_key => $7::text,
            _pause_at_stage => $8::text,
            _requested_at => $9::timestamptz,
            _max_documents => $10::int,
            _max_chunks_per_document => $11::int
        ) AS data`,
        [
            sequence.id,
            ownerUserId,
            "book.epub",
            "application/epub+zip",
            1234,
            sha,
            `imports/${sequence.id}/source/book.epub`,
            pauseAt,
            requestedAt,
            maxDocuments,
            maxChunksPerDocument,
        ],
    );

    return row.data;
}

async function startStage(tx, importId, stage) {
    const [row] = await tx.unsafe(
        `SELECT start_import_stage(
            _import_id => $1::bigint,
            _stage => $2::text
        ) AS data`,
        [importId, stage],
    );

    return row.data;
}

async function completeStage(
    tx,
    importId,
    stage,
    { handledStages, result = {}, title = null, titleSlug = null, rootSlug = null, conflict = null },
) {
    const [row] = await tx.unsafe(
        `SELECT complete_import_stage_and_enqueue_next(
            _import_id => $1::bigint,
            _stage => $2::text,
            _cache_key => $3::text,
            _artifact_prefix => $4::text,
            _result => $5::jsonb,
            _handled_stages => $6::text[],
            _title => $7::text,
            _title_slug => $8::text,
            _root_slug => $9::text,
            _slug_conflict_root_nanoid => $10::text
        ) AS data`,
        [
            importId,
            stage,
            `sha256:${"c".repeat(64)}`,
            `cache/${"a".repeat(64)}/${stage}/${"c".repeat(64)}/`,
            tx.json(result),
            handledStages,
            title,
            titleSlug,
            rootSlug,
            conflict,
        ],
    );

    return row.data;
}

async function pauseImport(tx, importId, stage) {
    const [row] = await tx.unsafe(
        `SELECT pause_import_before_stage(
            _import_id => $1::bigint,
            _stage => $2::text
        ) AS data`,
        [importId, stage],
    );

    return row.data;
}

async function resumeImport(tx, importId, handledStages) {
    const [row] = await tx.unsafe(
        `SELECT resume_import_stage(
            _import_id => $1::bigint,
            _handled_stages => $2::text[]
        ) AS data`,
        [importId, handledStages],
    );

    return row.data;
}

async function pauseImportNow(tx, importId) {
    const [row] = await tx.unsafe(
        `SELECT request_import_pause_now(
            _import_id => $1::bigint
        ) AS data`,
        [importId],
    );

    return row.data;
}

async function cancelImport(tx, importId) {
    const [row] = await tx.unsafe(
        `SELECT cancel_import(
            _import_id => $1::bigint
        ) AS data`,
        [importId],
    );

    return row.data;
}

async function pauseStageNow(tx, importId, stage) {
    const [row] = await tx.unsafe(
        `SELECT pause_import_stage_now(
            _import_id => $1::bigint,
            _stage => $2::text
        ) AS data`,
        [importId, stage],
    );

    return row.data;
}

async function rerunImport(tx, importId, fromStage, handledStages) {
    const [row] = await tx.unsafe(
        `SELECT rerun_import_from_stage(
            _import_id => $1::bigint,
            _from_stage => $2::text,
            _handled_stages => $3::text[]
        ) AS data`,
        [importId, fromStage, handledStages],
    );

    return row.data;
}

async function stageRows(tx, importId) {
    return await tx`
        SELECT stage, position, state, result, cache_key
          FROM import_stages
         WHERE import_id = ${importId}::bigint
         ORDER BY position
    `;
}

async function stageId(tx, importId, stage) {
    const [row] = await tx`
        SELECT id::text AS id
          FROM import_stages
         WHERE import_id = ${importId}::bigint
           AND stage = ${stage}
    `;

    return row.id;
}

async function beginTask(tx, stage, position, title, cacheKey = null) {
    const [row] = await tx.unsafe(
        `SELECT begin_import_task(
            _stage_id => $1::bigint,
            _position => $2::int,
            _title => $3::text,
            _cache_key => $4::text
        ) AS data`,
        [stage, position, title, cacheKey],
    );

    return row.data;
}

async function finishTask(
    tx,
    stage,
    position,
    title,
    { cacheKey = null, state = "succeeded", result = {}, error = null } = {},
) {
    const [row] = await tx.unsafe(
        `SELECT finish_import_task(
            _stage_id => $1::bigint,
            _position => $2::int,
            _title => $3::text,
            _cache_key => $4::text,
            _state => $5::text,
            _result => $6::jsonb,
            _error => $7::text
        ) AS data`,
        [stage, position, title, cacheKey, state, tx.json(result), error],
    );

    return row.data;
}

async function resetTaskStage(tx, stage) {
    const [row] = await tx.unsafe(
        `SELECT reset_import_stage_tasks(
            _stage_id => $1::bigint
        ) AS count`,
        [stage],
    );

    return row.count;
}

test.after(async () => {
    await sql?.end({ timeout: 5 });
});

test("create_import_with_stages creates five stages", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "create");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("create"),
        });

        assert.match(created.id, /^\d+$/);
        assert.equal(created.state, "pending");
        assert.equal(created.owner_user_id, ownerUserId);
        assert.match(created.root_nanoid, /^[0-9a-z]{10}$/);
        assert.match(created.requested_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

        const explicitRequest = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("create-explicit-request"),
            requestedAt: "2020-02-03T04:05:06Z",
        });
        assert.equal(explicitRequest.requested_at, "2020-02-03T04:05:06Z");
        assert.equal(explicitRequest.max_documents, null);
        assert.equal(explicitRequest.max_chunks_per_document, null);

        const limited = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("create-limits"),
            maxDocuments: 4,
            maxChunksPerDocument: 2,
        });
        assert.equal(limited.max_documents, 4);
        assert.equal(limited.max_chunks_per_document, 2);
        const startedLimited = await startStage(tx, limited.id, "metadata");
        assert.equal(startedLimited.import.max_documents, 4);
        assert.equal(startedLimited.import.max_chunks_per_document, 2);

        const stages = await stageRows(tx, created.id);
        assert.deepEqual(
            stages.map((stage) => [stage.stage, stage.position, stage.state]),
            [
                ["metadata", 1, "pending"],
                ["markdown", 2, "pending"],
                ["chunks", 3, "pending"],
                ["embeddings", 4, "pending"],
                ["index", 5, "pending"],
            ],
        );

        const paused = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("paused"),
            pauseAt: "metadata",
        });

        assert.equal(paused.state, "paused");
        assert.equal(paused.pause_at_stage, "metadata");
    });
});

test("start and complete metadata schedule the next handled stage", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "complete");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("complete"),
        });

        const started = await startStage(tx, created.id, "metadata");
        assert.equal(started.status, "running");
        assert.equal(started.import.state, "running");
        assert.equal(started.stage.state, "running");

        const completed = await completeStage(tx, created.id, "metadata", {
            handledStages: ["metadata", "markdown"],
            result: { title: "A Book" },
            title: "A Book",
            titleSlug: "a-book",
            rootSlug: `${created.root_nanoid}-a-book`,
        });

        assert.equal(completed.ok, true);
        assert.equal(completed.state, "pending");
        assert.equal(completed.next_stage, "markdown");
        assert.match(completed.job_id, /^\d+$/);
        assert.deepEqual(completed.skipped_stages, []);

        const stages = await stageRows(tx, created.id);
        assert.equal(stages[0].state, "succeeded");
        assert.equal(stages[0].result.title, "A Book");
        assert.equal(stages[1].state, "pending");
        assert.equal(stages[1].stage, "markdown");

        const [importRow] = await tx`
            SELECT title, title_slug, root_slug, state
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(importRow.title, "A Book");
        assert.equal(importRow.title_slug, "a-book");
        assert.equal(importRow.root_slug, `${created.root_nanoid}-a-book`);
        assert.equal(importRow.state, "pending");

        const [job] = await tx`
            SELECT kind, queue, payload, state
              FROM jobs
             WHERE id = ${completed.job_id}::bigint
        `;
        assert.equal(job.kind, "import.stage");
        assert.equal(job.queue, "import");
        assert.deepEqual(job.payload, { importId: created.id, stage: "markdown" });
        assert.equal(job.state, "pending");

        const again = await startStage(tx, created.id, "metadata");
        assert.equal(again.status, "already_completed");
    });
});

test("complete leaves remaining stages pending when no later handler exists", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "no-handler");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("no-handler"),
        });

        await startStage(tx, created.id, "metadata");
        const completed = await completeStage(tx, created.id, "metadata", {
            handledStages: ["metadata"],
            title: "Waiting Book",
            titleSlug: "waiting-book",
            rootSlug: `${created.root_nanoid}-waiting-book`,
        });

        assert.equal(completed.state, "pending");
        assert.equal(completed.next_stage, null);
        assert.equal(completed.waiting_for_handler, true);
        assert.equal(completed.job_id, null);

        const stages = await stageRows(tx, created.id);
        assert.equal(stages[0].state, "succeeded");
        assert.equal(stages[1].state, "pending");
        assert.equal(stages[2].state, "pending");
    });
});

test("complete runs all stages to succeeded when every stage is handled", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "all");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("all"),
        });
        const stages = ["metadata", "markdown", "chunks", "embeddings", "index"];

        for (const stage of stages) {
            const started = await startStage(tx, created.id, stage);

            if (started.status === "already_completed") continue;

            await completeStage(tx, created.id, stage, {
                handledStages: stages,
                title: stage === "metadata" ? "All Stages" : null,
                titleSlug: stage === "metadata" ? "all-stages" : null,
                rootSlug: stage === "metadata" ? `${created.root_nanoid}-all-stages` : null,
            });
        }

        const [row] = await tx`
            SELECT state, finished_at
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(row.state, "succeeded");
        assert.notEqual(row.finished_at, null);
    });
});

test("stage runner exposes the implemented import stages", async () => {
    const { handledImportStages } = await import("../../src/lib/server/imports/stage-runner.js");

    assert.deepEqual(handledImportStages(), ["metadata", "markdown", "chunks", "embeddings", "index"]);
});

test("fail_import_stage records the error and a retry starts the stage again", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "fail");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("fail"),
        });

        await startStage(tx, created.id, "metadata");
        const [failed] = await tx.unsafe(
            `SELECT fail_import_stage(
                _import_id => $1::bigint,
                _stage => $2::text,
                _error => $3::text
            ) AS data`,
            [created.id, "metadata", "boom".repeat(600)],
        );

        assert.equal(failed.data.state, "failed");
        assert.equal(failed.data.error.length, 2000);

        const [row] = await tx`
            SELECT state, last_error
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(row.state, "failed");
        assert.equal(row.last_error.length, 2000);

        const retry = await startStage(tx, created.id, "metadata");
        assert.equal(retry.status, "running");
        assert.equal(retry.import.state, "running");
        assert.equal(retry.stage.state, "running");
    });
});

test("create_import_with_stages_and_first_job enqueues the metadata job", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "first-job");
        const [sequence] = await tx`SELECT nextval(pg_get_serial_sequence('imports', 'id'))::text AS id`;
        const [row] = await tx.unsafe(
            `SELECT create_import_with_stages_and_first_job(
                _import_id => $1::bigint,
                _owner_user_id => $2::text,
                _source_file_name => 'book.epub',
                _source_content_type => 'application/epub+zip',
                _source_byte_size => 1234,
                _source_sha256 => $3::text,
                _source_object_key => $4::text
            ) AS data`,
            [sequence.id, ownerUserId, sourceSha("first-job"), `imports/${sequence.id}/source/book.epub`],
        );

        assert.equal(row.data.state, "pending");
        assert.equal(row.data.next_stage, "metadata");
        assert.match(row.data.job_id, /^\d+$/);

        const [job] = await tx`
            SELECT kind, queue, payload, state
              FROM jobs
             WHERE id = ${row.data.job_id}::bigint
        `;
        assert.equal(job.kind, "import.stage");
        assert.equal(job.queue, "import");
        assert.deepEqual(job.payload, { importId: sequence.id, stage: "metadata" });
        assert.equal(job.state, "pending");

        const [pausedSequence] = await tx`SELECT nextval(pg_get_serial_sequence('imports', 'id'))::text AS id`;
        const [paused] = await tx.unsafe(
            `SELECT create_import_with_stages_and_first_job(
                _import_id => $1::bigint,
                _owner_user_id => $2::text,
                _source_file_name => 'paused.epub',
                _source_content_type => 'application/epub+zip',
                _source_byte_size => 1234,
                _source_sha256 => $3::text,
                _source_object_key => $4::text,
                _pause_at_stage => 'metadata'
            ) AS data`,
            [
                pausedSequence.id,
                ownerUserId,
                sourceSha("first-job-paused"),
                `imports/${pausedSequence.id}/source/paused.epub`,
            ],
        );

        assert.equal(paused.data.state, "paused");
        assert.equal(paused.data.job_id, null);
    });
});

test("metadata conflict stops in waiting_confirmation and confirm continues", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "conflict");
        const first = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("conflict-first"),
        });
        const second = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("conflict-second"),
        });

        await startStage(tx, first.id, "metadata");
        await completeStage(tx, first.id, "metadata", {
            handledStages: ["metadata"],
            title: "Same Title",
            titleSlug: "same-title",
            rootSlug: `${first.root_nanoid}-same-title`,
        });

        const conflictRootNanoid = await findSlugConflictRootNanoid(
            {
                importId: Number(second.id),
                rootNanoid: second.root_nanoid,
                titleSlug: "same-title",
                sourceSha256: sourceSha("conflict-second"),
            },
            { db: tx },
        );
        assert.equal(conflictRootNanoid, first.root_nanoid);

        await startStage(tx, second.id, "metadata");
        const completed = await completeStage(tx, second.id, "metadata", {
            handledStages: ["metadata", "markdown"],
            title: "Same Title",
            titleSlug: "same-title",
            rootSlug: `${second.root_nanoid}-same-title`,
            conflict: conflictRootNanoid,
        });

        assert.equal(completed.state, "waiting_confirmation");
        assert.equal(completed.next_stage, null);
        assert.equal(completed.job_id, null);
        assert.equal(completed.slug_conflict_root_nanoid, first.root_nanoid);

        const [beforeConfirm] = await tx`
            SELECT state, slug_conflict_root_nanoid, slug_confirmed_at
              FROM imports
             WHERE id = ${second.id}::bigint
        `;
        assert.equal(beforeConfirm.state, "waiting_confirmation");
        assert.equal(beforeConfirm.slug_conflict_root_nanoid, first.root_nanoid);
        assert.equal(beforeConfirm.slug_confirmed_at, null);

        const [confirmed] = await tx.unsafe(
            `SELECT confirm_import_slug(
                _import_id => $1::bigint,
                _handled_stages => $2::text[]
            ) AS data`,
            [second.id, ["metadata", "markdown"]],
        );

        assert.equal(confirmed.data.ok, true);
        assert.equal(confirmed.data.confirmed, true);
        assert.equal(confirmed.data.state, "pending");
        assert.equal(confirmed.data.next_stage, "markdown");
        assert.match(confirmed.data.job_id, /^\d+$/);

        const [afterConfirm] = await tx`
            SELECT state, slug_confirmed_at
              FROM imports
             WHERE id = ${second.id}::bigint
        `;
        assert.equal(afterConfirm.state, "pending");
        assert.notEqual(afterConfirm.slug_confirmed_at, null);

        const stages = await stageRows(tx, second.id);
        assert.equal(stages[1].stage, "markdown");
        assert.equal(stages[1].state, "pending");

        const [again] = await tx.unsafe(
            `SELECT confirm_import_slug(
                _import_id => $1::bigint,
                _handled_stages => $2::text[]
            ) AS data`,
            [second.id, ["metadata", "markdown"]],
        );
        assert.equal(again.data.ok, false);
        assert.equal(again.data.reason, "import_not_waiting_confirmation");
    });
});

test(
    "rerun with another title keeps the published root slug and removes old sections",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const ownerUserId = await createUser(tx, "keep-published-slug");
            const created = await createImport(tx, {
                ownerUserId,
                sha: sourceSha("keep-published-slug"),
            });
            const oldRootSlug = `${created.root_nanoid}-old-title`;
            const oldConfig = buildImportConfig({
                importRecord: { root_nanoid: created.root_nanoid },
                metadata: { authors: [], contributors: [], language: "en", source_kind: "epub" },
                title: "Old Title",
                rootSlug: oldRootSlug,
            });
            const oldSectionNanoid = generateNanoid();
            const oldFiles = [
                {
                    relativePath: "old-section.md",
                    raw: `---\nepub_to_markdown_schema: 1\npath: old-section\nnanoid: ${oldSectionNanoid}\ntitle: Old Section\n---\n# Old Section\n\nOld body\n`,
                    frontmatter: {
                        epub_to_markdown_schema: 1,
                        path: "old-section",
                        nanoid: oldSectionNanoid,
                        title: "Old Section",
                    },
                    body: "# Old Section\n\nOld body\n",
                },
            ];
            const oldRequest = nodeSync.validateContentNodeSyncRequest(
                buildNodeSyncBody({ config: oldConfig, files: oldFiles }),
            );
            await nodeSync.syncContentNodes(tx, { ...oldRequest, ownerUserId });

            const publishedRootSlug = await findPublishedRootSlug(created.root_nanoid, { db: tx });
            assert.equal(publishedRootSlug, oldRootSlug);

            const slugs = resolveRootSlugs({
                rootNanoid: created.root_nanoid,
                title: "New Title",
                publishedRootSlug,
            });
            assert.equal(slugs.rootSlug, oldRootSlug);
            assert.equal(slugs.titleSlug, "old-title");

            const newConfig = buildImportConfig({
                importRecord: { root_nanoid: created.root_nanoid },
                metadata: { authors: [], contributors: [], language: "en", source_kind: "epub" },
                title: "New Title",
                rootSlug: slugs.rootSlug,
            });
            const newSectionNanoid = generateNanoid();
            const newFiles = [
                {
                    relativePath: "new-section.md",
                    raw: `---\nepub_to_markdown_schema: 1\npath: new-section\nnanoid: ${newSectionNanoid}\ntitle: New Section\n---\n# New Section\n\nNew body\n`,
                    frontmatter: {
                        epub_to_markdown_schema: 1,
                        path: "new-section",
                        nanoid: newSectionNanoid,
                        title: "New Section",
                    },
                    body: "# New Section\n\nNew body\n",
                },
            ];
            const newRequest = nodeSync.validateContentNodeSyncRequest(
                buildNodeSyncBody({ config: newConfig, files: newFiles }),
            );
            await nodeSync.syncContentNodes(tx, { ...newRequest, ownerUserId });

            const rows = await tx`
                SELECT slug, title
                  FROM hierarchical_content_nodes
                 WHERE slug = ${oldRootSlug}
                    OR starts_with(slug, ${`${oldRootSlug}/`})
                 ORDER BY depth, position, slug
            `;
            assert.deepEqual(
                rows.map((row) => [row.slug, row.title]),
                [
                    [oldRootSlug, "New Title"],
                    [`${oldRootSlug}/new-section`, "New Section"],
                ],
            );

            const [newRoot] = await tx`
                SELECT count(*)::int AS count
                  FROM hierarchical_content_nodes
                 WHERE slug = ${`${created.root_nanoid}-new-title`}
            `;
            assert.equal(newRoot.count, 0);

            const conflictRootNanoid = await findSlugConflictRootNanoid(
                {
                    importId: Number(created.id),
                    rootNanoid: created.root_nanoid,
                    titleSlug: slugs.titleSlug,
                    sourceSha256: sourceSha("keep-published-slug"),
                },
                { db: tx },
            );
            assert.equal(conflictRootNanoid, null);
        });
    },
);

test("a new book takes its root slug from its title", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "new-book-slug");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("new-book-slug"),
        });

        const publishedRootSlug = await findPublishedRootSlug(created.root_nanoid, { db: tx });
        assert.equal(publishedRootSlug, null);

        const slugs = resolveRootSlugs({
            rootNanoid: created.root_nanoid,
            title: "A Brand New Book",
            publishedRootSlug,
        });
        assert.deepEqual(slugs, {
            rootSlug: `${created.root_nanoid}-a-brand-new-book`,
            titleSlug: "a-brand-new-book",
        });
    });
});

test("findSlugConflictRootNanoid ignores the import own root node", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "self-conflict");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("self-conflict"),
        });

        await tx`
            INSERT INTO hierarchical_content_nodes (
                nanoid,
                slug,
                depth,
                position,
                title,
                markdown_source_file_estimate_token_count,
                owner_user_id
            )
            VALUES (
                ${created.root_nanoid},
                'shared-title',
                0,
                0,
                'Shared Title',
                0,
                ${ownerUserId}
            )
        `;

        const ownConflict = await findSlugConflictRootNanoid(
            {
                importId: Number(created.id),
                rootNanoid: created.root_nanoid,
                titleSlug: "shared-title",
                sourceSha256: sourceSha("self-conflict"),
            },
            { db: tx },
        );
        assert.equal(ownConflict, null);

        const otherConflict = await findSlugConflictRootNanoid(
            {
                importId: Number(created.id),
                rootNanoid: "zzzzzzzzzz",
                titleSlug: "shared-title",
                sourceSha256: sourceSha("self-conflict"),
            },
            { db: tx },
        );
        assert.equal(otherConflict, created.root_nanoid);
    });
});

test("pause stops before the target stage and resume continues", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "pause");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("pause"),
        });

        await startStage(tx, created.id, "metadata");
        const paused = await pauseImport(tx, created.id, "markdown");

        assert.equal(paused.ok, true);
        assert.equal(paused.state, "running");
        assert.equal(paused.pause_at_stage, "markdown");

        const refused = await pauseImport(tx, created.id, "metadata");
        assert.equal(refused.ok, false);
        assert.equal(refused.reason, "stage_already_started");

        const completed = await completeStage(tx, created.id, "metadata", {
            handledStages: ["metadata", "markdown"],
            title: "Paused Book",
            titleSlug: "paused-book",
            rootSlug: `${created.root_nanoid}-paused-book`,
        });

        assert.equal(completed.state, "paused");
        assert.equal(completed.next_stage, "markdown");
        assert.equal(completed.job_id, null);

        const [pausedRow] = await tx`
            SELECT state, pause_at_stage
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(pausedRow.state, "paused");
        assert.equal(pausedRow.pause_at_stage, "markdown");

        const resumed = await resumeImport(tx, created.id, ["metadata", "markdown"]);

        assert.equal(resumed.ok, true);
        assert.equal(resumed.resumed, true);
        assert.equal(resumed.state, "pending");
        assert.equal(resumed.next_stage, "markdown");
        assert.match(resumed.job_id, /^\d+$/);

        const [resumedRow] = await tx`
            SELECT state, pause_at_stage
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(resumedRow.state, "pending");
        assert.equal(resumedRow.pause_at_stage, null);

        const stages = await stageRows(tx, created.id);
        assert.equal(stages[1].state, "pending");

        const again = await resumeImport(tx, created.id, ["metadata", "markdown"]);
        assert.equal(again.ok, false);
        assert.equal(again.reason, "import_not_paused");
    });
});

test("resume cancels a pause request while the current stage is still running", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "cancel-pause");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("cancel-pause"),
        });

        await startStage(tx, created.id, "metadata");
        await pauseImport(tx, created.id, "markdown");

        const cancelled = await resumeImport(tx, created.id, ["metadata", "markdown"]);

        assert.equal(cancelled.ok, true);
        assert.equal(cancelled.cleared_pause, true);
        assert.equal(cancelled.state, "running");

        const completed = await completeStage(tx, created.id, "metadata", {
            handledStages: ["metadata", "markdown"],
            title: "Cancel Pause",
            titleSlug: "cancel-pause",
            rootSlug: `${created.root_nanoid}-cancel-pause`,
        });

        assert.equal(completed.state, "pending");
        assert.equal(completed.next_stage, "markdown");
        assert.match(completed.job_id, /^\d+$/);
    });
});

test("resume starts an import that was created paused before metadata", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "paused-created");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("paused-created"),
            pauseAt: "metadata",
        });

        assert.equal(created.state, "paused");

        const resumed = await resumeImport(tx, created.id, ["metadata"]);

        assert.equal(resumed.ok, true);
        assert.equal(resumed.state, "pending");
        assert.equal(resumed.next_stage, "metadata");
        assert.match(resumed.job_id, /^\d+$/);

        const started = await startStage(tx, created.id, "metadata");
        assert.equal(started.status, "running");
    });
});

test("pause now pauses a running stage and resume restarts it", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "pause-now");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("pause-now"),
        });

        await startStage(tx, created.id, "metadata");

        const requested = await pauseImportNow(tx, created.id);
        assert.equal(requested.ok, true);
        assert.equal(requested.state, "running");
        assert.equal(requested.pause_now_requested, true);
        assert.equal(requested.has_running_stage, true);

        const [importBeforeInterrupt] = await tx`
            SELECT state, pause_now_requested_at
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(importBeforeInterrupt.state, "running");
        assert.notEqual(importBeforeInterrupt.pause_now_requested_at, null);

        const interrupted = await pauseStageNow(tx, created.id, "metadata");
        assert.equal(interrupted.ok, true);
        assert.equal(interrupted.state, "paused");
        assert.equal(interrupted.stage_state, "paused");

        const [pausedImport] = await tx`
            SELECT state, pause_now_requested_at
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(pausedImport.state, "paused");
        assert.notEqual(pausedImport.pause_now_requested_at, null);

        const interruptedStages = await stageRows(tx, created.id);
        assert.equal(interruptedStages[0].state, "paused");

        const resumed = await resumeImport(tx, created.id, ["metadata"]);
        assert.equal(resumed.ok, true);
        assert.equal(resumed.resumed, true);
        assert.equal(resumed.state, "pending");
        assert.equal(resumed.next_stage, "metadata");
        assert.match(resumed.job_id, /^\d+$/);

        const [resumedImport] = await tx`
            SELECT state, pause_now_requested_at
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(resumedImport.state, "pending");
        assert.equal(resumedImport.pause_now_requested_at, null);

        const resumedStages = await stageRows(tx, created.id);
        assert.equal(resumedStages[0].state, "pending");

        const restarted = await startStage(tx, created.id, "metadata");
        assert.equal(restarted.status, "running");
    });
});

test("pause now pauses immediately when no stage is running", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "pause-now-pending");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("pause-now-pending"),
        });

        const requested = await pauseImportNow(tx, created.id);
        assert.equal(requested.ok, true);
        assert.equal(requested.state, "paused");
        assert.equal(requested.has_running_stage, false);

        const started = await startStage(tx, created.id, "metadata");
        assert.equal(started.status, "paused");

        const stages = await stageRows(tx, created.id);
        assert.equal(stages[0].state, "pending");
    });
});

test("resume cancels a pause now request while the stage still runs", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "cancel-pause-now");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("cancel-pause-now"),
        });

        await startStage(tx, created.id, "metadata");
        await pauseImportNow(tx, created.id);

        const cancelled = await resumeImport(tx, created.id, ["metadata"]);
        assert.equal(cancelled.ok, true);
        assert.equal(cancelled.cleared_pause_now, true);
        assert.equal(cancelled.state, "running");

        const [row] = await tx`
            SELECT state, pause_now_requested_at
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(row.state, "running");
        assert.equal(row.pause_now_requested_at, null);
    });
});

test("pause now is refused while waiting for slug confirmation", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "pause-now-conflict");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("pause-now-conflict"),
        });

        await startStage(tx, created.id, "metadata");
        await completeStage(tx, created.id, "metadata", {
            handledStages: ["metadata"],
            title: "Conflict",
            titleSlug: "conflict",
            rootSlug: `${created.root_nanoid}-conflict`,
            conflict: "bbbbbbbbbb",
        });

        const requested = await pauseImportNow(tx, created.id);
        assert.equal(requested.ok, false);
        assert.equal(requested.reason, "import_waiting_confirmation");
    });
});

test("cancel_import cancels active stages, tasks and pending jobs permanently", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "cancel-import");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("cancel-import"),
        });
        await startStage(tx, created.id, "metadata");
        const metadataStage = await stageId(tx, created.id, "metadata");
        await beginTask(tx, metadataStage, 0, "metadata");
        await tx`
            INSERT INTO jobs (kind, queue, payload)
            VALUES (
                'import.stage',
                'import',
                ${tx.json({ importId: created.id, stage: "metadata" })}
            )
        `;

        const cancelled = await cancelImport(tx, created.id);
        assert.equal(cancelled.ok, true);
        assert.equal(cancelled.state, "cancelled");
        assert.match(cancelled.cancelled_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
        assert.equal(cancelled.cancelled_batches, 0);
        assert.equal(cancelled.stopped_jobs, 1);
        assert.equal(cancelled.skipped_stages, 5);
        assert.equal(cancelled.skipped_tasks, 1);

        const [row] = await tx`
            SELECT state, finished_at, pause_at_stage, pause_now_requested_at, last_error
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(row.state, "cancelled");
        assert.notEqual(row.finished_at, null);
        assert.equal(row.pause_at_stage, null);
        assert.equal(row.pause_now_requested_at, null);
        assert.equal(row.last_error, null);

        const stages = await tx`
            SELECT state, result
              FROM import_stages
             WHERE import_id = ${created.id}::bigint
             ORDER BY position
        `;
        assert.equal(stages.length, 5);
        for (const stage of stages) {
            assert.equal(stage.state, "skipped");
            assert.equal(stage.result.reason, "import_cancelled");
        }

        const [task] = await tx`
            SELECT state, result
              FROM import_tasks
             WHERE stage_id = ${metadataStage}::bigint
               AND position = 0
        `;
        assert.equal(task.state, "skipped");
        assert.equal(task.result.reason, "import_cancelled");

        const [job] = await tx`
            SELECT state, last_error
              FROM jobs
             WHERE payload->>'importId' = ${created.id}::text
               AND kind = 'import.stage'
             ORDER BY id DESC
             LIMIT 1
        `;
        assert.equal(job.state, "failed");
        assert.equal(job.last_error, "import cancelled");

        const again = await cancelImport(tx, created.id);
        assert.equal(again.ok, false);
        assert.equal(again.reason, "import_already_finished");

        const started = await startStage(tx, created.id, "metadata");
        assert.equal(started.status, "cancelled");

        const resumed = await resumeImport(tx, created.id, ["metadata"]);
        assert.equal(resumed.ok, false);
        assert.equal(resumed.reason, "import_already_finished");

        const [failed] = await tx.unsafe(
            `SELECT fail_import_stage(
                _import_id => $1::bigint,
                _stage => $2::text,
                _error => $3::text
            ) AS data`,
            [created.id, "metadata", "late failure"],
        );
        assert.equal(failed.data.ok, false);
        assert.equal(failed.data.reason, "import_cancelled");

        const [stillCancelled] = await tx`
            SELECT state FROM imports WHERE id = ${created.id}::bigint
        `;
        assert.equal(stillCancelled.state, "cancelled");

        const rerun = await rerunImport(tx, created.id, "metadata", [
            "metadata",
            "markdown",
            "chunks",
            "embeddings",
            "index",
        ]);
        assert.equal(rerun.ok, true);
        assert.equal(rerun.state, "pending");
    });
});

test("cancel_import cancels active batches and their pending jobs", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "cancel-batch");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("cancel-batch"),
        });
        await startStage(tx, created.id, "embeddings");
        const [batch] = await tx.unsafe(
            `SELECT start_import_stage_batch(
                _import_id => $1::bigint,
                _stage => $2::text,
                _batch_key => $3::text,
                _cache_key => $4::text,
                _artifact_prefix => $5::text,
                _job_kind => $6::text,
                _job_queue => $7::text,
                _jobs => $8::jsonb,
                _finalize_kind => $9::text,
                _finalize_queue => $10::text,
                _finalize_payload => $11::jsonb
            ) AS data`,
            [
                created.id,
                "embeddings",
                `import:${created.id}:embeddings:0`,
                `sha256:${"9".repeat(64)}`,
                `cache/prefix/${"9".repeat(64)}/`,
                "import.embeddings.batch",
                "import",
                tx.json([
                    { importId: String(created.id), stage: "embeddings", position: 0, path: "a.md" },
                    { importId: String(created.id), stage: "embeddings", position: 1, path: "b.md" },
                ]),
                "import.embeddings.finalize",
                "import",
                tx.json({ importId: String(created.id), stage: "embeddings" }),
            ],
        );

        const cancelled = await cancelImport(tx, created.id);
        assert.equal(cancelled.ok, true);
        assert.equal(cancelled.cancelled_batches, 1);
        assert.equal(cancelled.stopped_jobs, 2);

        const [batchRow] = await tx`
            SELECT state, error
              FROM job_batches
             WHERE id = ${batch.data.batch.id}::bigint
        `;
        assert.equal(batchRow.state, "cancelled");
        assert.equal(batchRow.error, "import cancelled");

        const jobs = await tx`
            SELECT state, last_error
              FROM jobs
             WHERE batch_id = ${batch.data.batch.id}::bigint
             ORDER BY id
        `;
        assert.equal(jobs.length, 2);
        for (const job of jobs) {
            assert.equal(job.state, "failed");
            assert.equal(job.last_error, "import cancelled");
        }

        const [stage] = await tx`
            SELECT state, result
              FROM import_stages
             WHERE import_id = ${created.id}::bigint
               AND stage = 'embeddings'
        `;
        assert.equal(stage.state, "skipped");
        assert.equal(stage.result.reason, "import_cancelled");
    });
});

test("rerun resets stages from metadata, clears metadata fields and keeps costs", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "rerun");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("rerun"),
            requestedAt: "2020-01-01T00:00:00Z",
            maxDocuments: 4,
            maxChunksPerDocument: 2,
        });

        await startStage(tx, created.id, "metadata");
        await completeStage(tx, created.id, "metadata", {
            handledStages: ["metadata"],
            title: "Old Title",
            titleSlug: "old-title",
            rootSlug: `${created.root_nanoid}-old-title`,
        });
        await startStage(tx, created.id, "markdown");
        await completeStage(tx, created.id, "markdown", {
            handledStages: ["metadata", "markdown"],
        });
        await tx`
            INSERT INTO cost_entries (
                user_id,
                import_id,
                origin,
                operation,
                provider,
                model,
                input_tokens,
                amount_usd
            )
            VALUES (
                ${ownerUserId},
                ${created.id}::bigint,
                'import',
                'embedding',
                'voyage',
                'voyage-4',
                1000,
                0.00006
            )
        `;

        const rerun = await rerunImport(tx, created.id, "metadata", ["metadata"]);

        assert.equal(rerun.ok, true);
        assert.equal(rerun.state, "pending");
        assert.equal(rerun.from_stage, "metadata");
        assert.equal(rerun.next_stage, "metadata");
        assert.match(rerun.job_id, /^\d+$/);

        const [importRow] = await tx`
            SELECT title, title_slug, root_slug, slug_conflict_root_nanoid, slug_confirmed_at, state, finished_at, requested_at, max_documents, max_chunks_per_document
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(importRow.title, null);
        assert.equal(importRow.title_slug, null);
        assert.equal(importRow.root_slug, null);
        assert.equal(importRow.slug_conflict_root_nanoid, null);
        assert.equal(importRow.slug_confirmed_at, null);
        assert.equal(importRow.state, "pending");
        assert.equal(importRow.finished_at, null);
        assert.ok(new Date(importRow.requested_at).getTime() > Date.parse("2020-01-01T00:00:00Z"));
        assert.equal(importRow.max_documents, 4);
        assert.equal(importRow.max_chunks_per_document, 2);

        const stages = await stageRows(tx, created.id);
        assert.equal(stages[0].state, "pending");
        assert.equal(stages[0].cache_key, null);
        assert.deepEqual(stages[0].result, {});
        assert.equal(stages[2].state, "pending");

        const [costRow] = await tx`
            SELECT count(*)::int AS count, sum(amount_usd)::float8 AS total
              FROM cost_entries
             WHERE import_id = ${created.id}::bigint
        `;
        assert.equal(costRow.count, 1);
        assert.equal(costRow.total, 0.00006);
    });
});

test("rerun from markdown keeps metadata fields and schedules markdown", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "rerun-markdown");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("rerun-markdown"),
            requestedAt: "2020-01-01T00:00:00Z",
        });

        await startStage(tx, created.id, "metadata");
        await completeStage(tx, created.id, "metadata", {
            handledStages: ["metadata"],
            title: "Keep Title",
            titleSlug: "keep-title",
            rootSlug: `${created.root_nanoid}-keep-title`,
        });

        const rerun = await rerunImport(tx, created.id, "markdown", ["metadata", "markdown"]);

        assert.equal(rerun.ok, true);
        assert.equal(rerun.state, "pending");
        assert.equal(rerun.from_stage, "markdown");
        assert.equal(rerun.next_stage, "markdown");
        assert.match(rerun.job_id, /^\d+$/);

        const [importRow] = await tx`
            SELECT title, title_slug, root_slug, requested_at
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        assert.equal(importRow.title, "Keep Title");
        assert.equal(importRow.title_slug, "keep-title");
        assert.equal(importRow.root_slug, `${created.root_nanoid}-keep-title`);
        assert.ok(new Date(importRow.requested_at).getTime() > Date.parse("2020-01-01T00:00:00Z"));

        const stages = await stageRows(tx, created.id);
        assert.equal(stages[0].state, "succeeded");
        assert.equal(stages[2].state, "pending");
    });
});

test(
    "rerun refuses an import with an active job and an incomplete previous stage",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const ownerUserId = await createUser(tx, "rerun-refused");
            const stages = ["metadata", "markdown", "chunks", "embeddings", "index"];

            const [sequence] = await tx`SELECT nextval(pg_get_serial_sequence('imports', 'id'))::text AS id`;
            const [created] = await tx.unsafe(
                `SELECT create_import_with_stages_and_first_job(
                _import_id => $1::bigint,
                _owner_user_id => $2::text,
                _source_file_name => 'active.epub',
                _source_content_type => 'application/epub+zip',
                _source_byte_size => 1234,
                _source_sha256 => $3::text,
                _source_object_key => $4::text
            ) AS data`,
                [sequence.id, ownerUserId, sourceSha("rerun-active"), `imports/${sequence.id}/source/active.epub`],
            );

            const activeResult = await rerunImport(tx, sequence.id, "metadata", stages);
            assert.equal(activeResult.ok, false);
            assert.equal(activeResult.reason, "import_has_active_job");
            assert.equal(created.data.next_stage, "metadata");

            const incomplete = await createImport(tx, {
                ownerUserId,
                sha: sourceSha("rerun-incomplete"),
            });

            const refusedChunks = await rerunImport(tx, incomplete.id, "chunks", stages);
            assert.equal(refusedChunks.ok, false);
            assert.equal(refusedChunks.reason, "previous_stage_incomplete");
        });
    },
);

test("read functions return the imports list, detail, stages and costs", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "read");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("read"),
            maxDocuments: 4,
            maxChunksPerDocument: 2,
        });

        await tx`
            INSERT INTO cost_entries (
                user_id,
                import_id,
                origin,
                operation,
                provider,
                model,
                input_tokens,
                amount_usd
            )
            VALUES (
                ${ownerUserId},
                ${created.id}::bigint,
                'import',
                'embedding',
                'voyage',
                'voyage-4',
                1000,
                0.00006
            )
        `;

        const [listRow] = await tx.unsafe(
            `SELECT get_imports_page_data(
                _limit => $1::int,
                _offset => $2::int
            ) AS data`,
            [10, 0],
        );
        const found = listRow.data.imports.find((entry) => entry.id === created.id);

        assert.ok(found);
        assert.equal(found.state, "pending");
        assert.equal(found.root_nanoid, created.root_nanoid);
        assert.equal(found.stages_done, 0);
        assert.equal(found.stages_total, 5);
        assert.equal(found.max_documents, 4);
        assert.equal(found.max_chunks_per_document, 2);
        assert.match(found.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
        assert.match(found.requested_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
        assert.match(found.last_activity_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

        const [detailRow] = await tx.unsafe(
            `SELECT get_import_page_data(
                _import_id => $1::bigint
            ) AS data`,
            [created.id],
        );
        const detail = detailRow.data;

        assert.equal(detail.import.id, created.id);
        assert.equal(detail.import.max_documents, 4);
        assert.equal(detail.import.max_chunks_per_document, 2);
        assert.match(detail.import.requested_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
        assert.equal(detail.stages.length, 5);
        assert.equal(detail.stages[0].stage, "metadata");
        assert.equal(detail.stages[1].stage, "markdown");
        assert.equal(detail.stages[1].state, "pending");
        assert.equal(detail.cost.entries, 1);
        assert.equal(detail.cost.total_usd, 0.00006);
        assert.equal(detail.cost.has_unknown_amount, false);
        assert.equal(detail.has_active_job, false);

        const [missing] = await tx.unsafe(
            `SELECT get_import_page_data(
                _import_id => $1::bigint
            ) AS data`,
            [999999999],
        );
        assert.equal(missing.data, null);
    });
});

test(
    "imports list is ordered by latest activity across imports, stages and tasks",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const ownerUserId = await createUser(tx, "activity-order");
            const importOnly = await createImport(tx, { ownerUserId, sha: sourceSha("activity-import") });
            const stageOnly = await createImport(tx, { ownerUserId, sha: sourceSha("activity-stage") });
            const taskOnly = await createImport(tx, { ownerUserId, sha: sourceSha("activity-task") });
            const idle = await createImport(tx, { ownerUserId, sha: sourceSha("activity-idle") });
            const taskStageId = await stageId(tx, taskOnly.id, "markdown");
            await beginTask(tx, taskStageId, 0, "markdown/01-intro.md");

            const importIds = [idle.id, importOnly.id, stageOnly.id, taskOnly.id];

            await tx.unsafe("SET LOCAL session_replication_role = replica");
            await tx`
            UPDATE imports
               SET updated_at = '2020-01-01T00:00:00Z'::timestamptz
             WHERE id = ANY(${importIds}::bigint[])
        `;
            await tx`
            UPDATE import_stages
               SET updated_at = '2020-01-01T00:00:00Z'::timestamptz
             WHERE import_id = ANY(${importIds}::bigint[])
        `;
            await tx`
            UPDATE import_tasks task
               SET updated_at = '2020-01-01T00:00:00Z'::timestamptz
              FROM import_stages stage
             WHERE task.stage_id = stage.id
               AND stage.import_id = ANY(${importIds}::bigint[])
        `;
            await tx`
            UPDATE imports
               SET updated_at = '2020-01-02T00:00:00Z'::timestamptz
             WHERE id = ${importOnly.id}::bigint
        `;
            await tx`
            UPDATE import_stages
               SET updated_at = '2020-01-03T00:00:00Z'::timestamptz
             WHERE import_id = ${stageOnly.id}::bigint
               AND stage = 'metadata'
        `;
            await tx`
            UPDATE import_tasks
               SET updated_at = '2020-01-04T00:00:00Z'::timestamptz
             WHERE stage_id = ${taskStageId}::bigint
               AND position = 0
        `;
            await tx.unsafe("SET LOCAL session_replication_role = origin");

            const [listRow] = await tx.unsafe(
                `SELECT get_imports_page_data(
                _limit => $1::int,
                _offset => $2::int
            ) AS data`,
                [100, 0],
            );
            const idSet = new Set(importIds);
            const ordered = listRow.data.imports.filter((entry) => idSet.has(entry.id));

            assert.deepEqual(
                ordered.map((entry) => entry.id),
                [taskOnly.id, stageOnly.id, importOnly.id, idle.id],
            );
            assert.deepEqual(
                ordered.map((entry) => entry.last_activity_at),
                ["2020-01-04T00:00:00Z", "2020-01-03T00:00:00Z", "2020-01-02T00:00:00Z", "2020-01-01T00:00:00Z"],
            );
        });
    },
);

test("import tasks track one unit across begin, finish and retry", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "tasks");
        const created = await createImport(tx, { ownerUserId, sha: sourceSha("tasks") });
        const markdownStage = await stageId(tx, created.id, "markdown");

        const started = await beginTask(tx, markdownStage, 0, "markdown/01-intro.md", "sha256:task-a");

        assert.equal(started.state, "running");
        assert.equal(started.position, 0);
        assert.equal(started.title, "markdown/01-intro.md");
        assert.equal(started.cache_key, "sha256:task-a");
        assert.match(started.started_at, /^\d{4}-\d{2}-\d{2}T/);
        assert.equal(started.finished_at, null);

        const finished = await finishTask(tx, markdownStage, 0, "markdown/01-intro.md", {
            cacheKey: "sha256:task-a",
            result: { bytes: 120, cache_hit: false },
        });

        assert.equal(finished.id, started.id);
        assert.equal(finished.state, "succeeded");
        assert.equal(finished.result.bytes, 120);
        assert.equal(finished.error, null);
        assert.match(finished.finished_at, /^\d{4}-\d{2}-\d{2}T/);

        const restarted = await beginTask(tx, markdownStage, 0, "markdown/01-intro.md");
        assert.equal(restarted.id, started.id);
        assert.equal(restarted.state, "running");
        assert.equal(restarted.cache_key, "sha256:task-a");
        assert.equal(restarted.finished_at, null);

        const cacheHit = await finishTask(tx, markdownStage, 1, "markdown/02-next.md", {
            cacheKey: "sha256:task-b",
            result: { cache_hit: true },
        });
        assert.equal(cacheHit.state, "succeeded");
        assert.equal(cacheHit.result.cache_hit, true);

        const rows = (
            await tx`
            SELECT position, state, title
              FROM import_tasks
             WHERE stage_id = ${markdownStage}::bigint
             ORDER BY position
        `
        ).map((row) => ({ position: row.position, state: row.state, title: row.title }));
        assert.deepEqual(rows, [
            { position: 0, state: "running", title: "markdown/01-intro.md" },
            { position: 1, state: "succeeded", title: "markdown/02-next.md" },
        ]);
    });
});

test("import tasks record failures, reset by stage and delete with their stage", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "task-failure");
        const created = await createImport(tx, { ownerUserId, sha: sourceSha("task-failure") });
        const metadataStage = await stageId(tx, created.id, "metadata");
        const markdownStage = await stageId(tx, created.id, "markdown");
        const indexStage = await stageId(tx, created.id, "index");

        await startStage(tx, created.id, "metadata");
        await completeStage(tx, created.id, "metadata", {
            handledStages: ["metadata"],
            title: "Task Book",
            titleSlug: "task-book",
            rootSlug: `${created.root_nanoid}-task-book`,
        });
        const metadataTask = await finishTask(tx, metadataStage, 0, "metadata", {
            result: { cache_hit: false },
        });
        await beginTask(tx, markdownStage, 0, "markdown/01.md");
        const failed = await finishTask(tx, markdownStage, 0, "markdown/01.md", {
            state: "failed",
            error: "line failed ".repeat(400),
        });

        assert.equal(failed.state, "failed");
        assert.equal(failed.error.length, 2000);

        await finishTask(tx, indexStage, 0, "index");

        const [rerun] = await tx.unsafe(
            `SELECT rerun_import_from_stage(
                _import_id => $1::bigint,
                _from_stage => $2::text,
                _handled_stages => $3::text[]
            ) AS data`,
            [created.id, "markdown", ["metadata", "markdown"]],
        );
        assert.equal(rerun.data.ok, true);

        const remaining = (
            await tx`
            SELECT t.position, t.title
              FROM import_tasks t
             WHERE t.stage_id IN (${metadataStage}::bigint, ${markdownStage}::bigint, ${indexStage}::bigint)
             ORDER BY t.position
        `
        ).map((row) => ({ position: row.position, title: row.title }));
        assert.deepEqual(remaining, [{ position: 0, title: "metadata" }]);
        assert.ok(metadataTask.id);

        await finishTask(tx, markdownStage, 0, "markdown/01.md");
        assert.equal(await resetTaskStage(tx, markdownStage), 1);
        assert.equal(await resetTaskStage(tx, markdownStage), 0);

        await finishTask(tx, markdownStage, 0, "markdown/01.md");
        await tx`DELETE FROM import_stages WHERE id = ${markdownStage}::bigint`;
        const [remainingAfterCascade] = await tx`
            SELECT count(*)::int AS count FROM import_tasks WHERE stage_id = ${markdownStage}::bigint
        `;
        assert.equal(remainingAfterCascade.count, 0);
    });
});

test("embedding costs record the import and stage", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "cost-attribution");
        const created = await createImport(tx, { ownerUserId, sha: sourceSha("cost-attribution") });
        const stage = await stageId(tx, created.id, "embeddings");
        const entry = await recordCostEntry(
            {
                userId: ownerUserId,
                importId: created.id,
                stageId: stage,
                origin: "import",
                operation: "embedding",
                provider: "voyage",
                model: "voyage-4",
                inputTokens: 1000,
            },
            { db: tx },
        );

        assert.equal(entry.amountUsd, 0.00006);

        const [row] = await tx`
            SELECT import_id::text AS import_id, stage_id::text AS stage_id, origin
              FROM cost_entries
             WHERE id = ${entry.id}::bigint
        `;

        assert.equal(row.import_id, created.id);
        assert.equal(row.stage_id, stage);
        assert.equal(row.origin, "import");
    });
});

test("completing the index stage enqueues one BM25 reindex job", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "reindex-job");
        const created = await createImport(tx, {
            ownerUserId,
            sha: sourceSha("reindex-job"),
        });
        const stages = ["metadata", "markdown", "chunks", "embeddings", "index"];

        for (const stage of stages) {
            const started = await startStage(tx, created.id, stage);

            if (started.status === "already_completed") continue;

            await completeStage(tx, created.id, stage, {
                handledStages: stages,
                title: stage === "metadata" ? "Reindex Book" : null,
                titleSlug: stage === "metadata" ? "reindex-book" : null,
                rootSlug: stage === "metadata" ? `${created.root_nanoid}-reindex-book` : null,
            });
        }

        const [job] = await tx`
            SELECT id::text AS id, kind, state, payload
              FROM jobs
             WHERE kind = 'bm25.reindex'
             ORDER BY jobs.id DESC
             LIMIT 1
        `;
        const [stage] = await tx`
            SELECT result
              FROM import_stages
             WHERE import_id = ${created.id}::bigint
               AND stage = 'index'
        `;

        assert.equal(job.kind, "bm25.reindex");
        assert.equal(job.state, "pending");
        assert.deepEqual(job.payload, {});
        assert.equal(stage.result.reindex, "queued");
        assert.equal(stage.result.reindex_job_id, job.id);
    });
});

test(
    "completing the index stage clears root_deleted_at after a rerun recreates the book",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const ownerUserId = await createUser(tx, "reindex-after-delete");
            const created = await createImport(tx, { ownerUserId, sha: sourceSha("reindex-after-delete") });
            const rootSlug = `${created.root_nanoid}-reindex-after-delete`;

            await tx`
            INSERT INTO hierarchical_content_nodes (
                nanoid,
                slug,
                depth,
                position,
                title,
                markdown_source_file_estimate_token_count,
                owner_user_id
            )
            VALUES (
                ${created.root_nanoid},
                ${rootSlug},
                0,
                0,
                'Reindex After Delete',
                0,
                ${ownerUserId}
            )
        `;
            await tx`
            UPDATE imports
               SET root_deleted_at = now()
             WHERE id = ${created.id}::bigint
        `;

            await startStage(tx, created.id, "index");
            await completeStage(tx, created.id, "index", { handledStages: null });

            const [importRow] = await tx`
            SELECT root_deleted_at
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
            const [pageRow] = await tx.unsafe(`SELECT get_import_page_data(_import_id => $1::bigint) AS data`, [
                created.id,
            ]);

            assert.equal(importRow.root_deleted_at, null);
            assert.equal(pageRow.data.has_book, true);
            assert.equal(pageRow.data.import.root_deleted_at, null);
        });
    },
);

test("delete_imported_book removes the subtree and source rows and keeps history", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "delete-book");
        const created = await createImport(tx, { ownerUserId, sha: sourceSha("delete-book") });
        const rootSlug = `${created.root_nanoid}-delete-book`;
        const [root] = await tx`
            INSERT INTO hierarchical_content_nodes (
                nanoid,
                slug,
                depth,
                position,
                title,
                markdown_source_file_estimate_token_count,
                owner_user_id
            )
            VALUES (
                ${created.root_nanoid},
                ${rootSlug},
                0,
                0,
                'Delete Book',
                0,
                ${ownerUserId}
            )
            RETURNING id
        `;
        await tx`
            INSERT INTO hierarchical_content_nodes (slug, parent_id, depth, position, title, content, markdown_source_file, markdown_source_file_hash, markdown_source_file_estimate_token_count, owner_user_id)
            VALUES (
                ${`${rootSlug}/chapter`},
                ${root.id},
                1,
                0,
                'Chapter',
                'Chapter body',
                ${`books/${rootSlug}/markdown/chapter.md`},
                ${sourceSha("chapter")},
                10,
                ${ownerUserId}
            )
        `;
        await tx`
            INSERT INTO content_node_source_files (node_slug, object_key, file_name, content_type, byte_size, sha256)
            VALUES (${rootSlug}, ${`books/${rootSlug}/book.epub`}, 'book.epub', 'application/epub+zip', 1234, ${sourceSha("delete-book")})
        `;
        const [job] = await tx`
            INSERT INTO jobs (kind, payload)
            VALUES ('import.stage', ${tx.json({ importId: created.id, stage: "metadata" })}::jsonb)
            RETURNING id
        `;

        const [refused] = await tx.unsafe(`SELECT delete_imported_book(_nanoid => $1::text) AS data`, [
            created.root_nanoid,
        ]);
        assert.equal(refused.data.ok, false);
        assert.equal(refused.data.reason, "import_has_active_job");

        await tx`UPDATE jobs SET state = 'failed', finished_at = now() WHERE id = ${job.id}`;

        const [deleted] = await tx.unsafe(`SELECT delete_imported_book(_nanoid => $1::text) AS data`, [
            created.root_nanoid,
        ]);
        assert.equal(deleted.data.ok, true);
        assert.equal(deleted.data.deleted_nodes, 2);
        assert.equal(deleted.data.deleted_source_files, 1);

        const [remainingNodes] = await tx`
            SELECT count(*)::int AS count
              FROM hierarchical_content_nodes
             WHERE slug = ${rootSlug} OR starts_with(slug, ${`${rootSlug}/`})
        `;
        const [remainingSources] = await tx`
            SELECT count(*)::int AS count
              FROM content_node_source_files
             WHERE node_slug = ${rootSlug}
        `;
        const [importRow] = await tx`
            SELECT root_deleted_at, state
              FROM imports
             WHERE id = ${created.id}::bigint
        `;
        const stages = await stageRows(tx, created.id);

        assert.equal(remainingNodes.count, 0);
        assert.equal(remainingSources.count, 0);
        assert.notEqual(importRow.root_deleted_at, null);
        assert.equal(importRow.state, "pending");
        assert.equal(stages.length, 5);
    });
});

test("import page data includes nested tasks, cost lines and book existence", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "import-detail");
        const created = await createImport(tx, { ownerUserId, sha: sourceSha("import-detail") });
        const rootSlug = `${created.root_nanoid}-detail-book`;
        const markdownStage = await stageId(tx, created.id, "markdown");
        const embeddingsStage = await stageId(tx, created.id, "embeddings");

        await tx`
            INSERT INTO hierarchical_content_nodes (nanoid, slug, depth, position, title, markdown_source_file_estimate_token_count, owner_user_id)
            VALUES (${created.root_nanoid}, ${rootSlug}, 0, 0, 'Detail Book', 0, ${ownerUserId})
        `;

        await beginTask(tx, markdownStage, 0, "PDF batch");
        await beginTask(tx, markdownStage, 1, "PDF batch · file 1");
        await tx`
            UPDATE import_tasks
               SET parent_task_id = (
                   SELECT id FROM import_tasks WHERE stage_id = ${markdownStage}::bigint AND position = 0
               )
             WHERE stage_id = ${markdownStage}::bigint
               AND position = 1
        `;
        await finishTask(tx, markdownStage, 1, "PDF batch · file 1", { result: { chunks: 2 } });
        await beginTask(tx, markdownStage, 2, "PDF batch · file 2");
        await tx`
            UPDATE import_tasks
               SET parent_task_id = (
                   SELECT id FROM import_tasks WHERE stage_id = ${markdownStage}::bigint AND position = 0
               )
             WHERE stage_id = ${markdownStage}::bigint
               AND position = 2
        `;
        await finishTask(tx, markdownStage, 2, "PDF batch · file 2", { result: { chunks: 3 } });
        await finishTask(tx, markdownStage, 0, "PDF batch", { result: { files: 2 } });

        await recordCostEntry(
            {
                userId: ownerUserId,
                importId: created.id,
                stageId: embeddingsStage,
                origin: "import",
                operation: "embedding",
                provider: "voyage",
                model: "voyage-4",
                inputTokens: 1000,
            },
            { db: tx },
        );

        const [row] = await tx.unsafe(`SELECT get_import_page_data(_import_id => $1::bigint) AS data`, [created.id]);
        const detail = row.data;
        const markdown = detail.stages.find((stage) => stage.stage === "markdown");

        assert.equal(detail.has_book, true);
        assert.equal(markdown.tasks.length, 1);
        assert.equal(markdown.tasks[0].title, "PDF batch");
        assert.equal(markdown.tasks[0].state, "succeeded");
        assert.equal(markdown.tasks[0].children.length, 2);
        assert.equal(markdown.tasks[0].children[0].title, "PDF batch · file 1");
        assert.equal(markdown.tasks[0].children[0].result.chunks, 2);
        assert.equal(markdown.tasks[0].children[1].title, "PDF batch · file 2");
        assert.equal(markdown.tasks[0].children[1].result.chunks, 3);
        assert.equal(detail.cost.entries, 1);
        assert.equal(detail.cost.lines.length, 1);
        assert.equal(detail.cost.lines[0].stage, "embeddings");
        assert.equal(detail.cost.lines[0].provider, "voyage");
        assert.equal(Number(detail.cost.lines[0].amount_usd), 0.00006);
        assert.equal(detail.has_active_job, false);
    });
});

test("import page signature stays stable until page data changes", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "import-signature");
        const created = await createImport(tx, { ownerUserId, sha: sourceSha("import-signature") });
        const markdownStage = await stageId(tx, created.id, "markdown");
        const embeddingsStage = await stageId(tx, created.id, "embeddings");
        const browse = async (importId) => {
            const [row] = await tx.unsafe(
                `SELECT get_import_page_signature(
                    _import_id => $1::bigint
                ) AS signature`,
                [importId],
            );

            return row.signature;
        };

        const initial = await browse(created.id);
        assert.match(initial, /^[0-9a-f]{32}$/);
        assert.equal(await browse(created.id), initial);

        await beginTask(tx, markdownStage, 0, "markdown/01.md");
        const afterTask = await browse(created.id);
        assert.notEqual(afterTask, initial);

        await recordCostEntry(
            {
                userId: ownerUserId,
                importId: created.id,
                stageId: embeddingsStage,
                origin: "import",
                operation: "embedding",
                provider: "voyage",
                model: "voyage-4",
                inputTokens: 1000,
            },
            { db: tx },
        );
        const afterCost = await browse(created.id);
        assert.notEqual(afterCost, afterTask);

        const [job] = await tx`
            INSERT INTO jobs (kind, payload)
            VALUES ('import.stage', ${tx.json({ importId: created.id })}::jsonb)
            RETURNING id
        `;
        const afterJob = await browse(created.id);
        assert.notEqual(afterJob, afterCost);

        await tx`UPDATE jobs SET state = 'succeeded', finished_at = now() WHERE id = ${job.id}`;
        const afterJobEnd = await browse(created.id);
        assert.notEqual(afterJobEnd, afterJob);

        await tx`
            INSERT INTO hierarchical_content_nodes (nanoid, slug, depth, position, title, markdown_source_file_estimate_token_count, owner_user_id)
            VALUES (${created.root_nanoid}, ${`${created.root_nanoid}-signature-book`}, 0, 0, 'Signature Book', 0, ${ownerUserId})
        `;
        const afterBook = await browse(created.id);
        assert.notEqual(afterBook, afterJobEnd);

        assert.equal(await browse(999999999), null);
    });
});

test("syncs quotation metadata and detects a changed attribution", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "chunk-quote");
        const rootSlug = `${ownerUserId}-chunk-quote-book`;
        const markdownPath = `books/${rootSlug}/markdown/chapter.md`;
        const [root] = await tx`
            INSERT INTO hierarchical_content_nodes (
                slug,
                depth,
                position,
                title,
                markdown_source_file_estimate_token_count,
                owner_user_id
            )
            VALUES (${rootSlug}, 0, 0, 'Chunk Quote Book', 0, ${ownerUserId})
            RETURNING id
        `;
        const [node] = await tx`
            INSERT INTO hierarchical_content_nodes (
                slug,
                parent_id,
                depth,
                position,
                title,
                content,
                markdown_source_file,
                markdown_source_file_hash,
                markdown_source_file_estimate_token_count,
                owner_user_id
            )
            VALUES (
                ${`${rootSlug}/chapter`},
                ${root.id},
                1,
                0,
                'Chapter',
                ${"> Il y a une nuit dans la nuit.\n>\n> — Joë BOUSQUET"},
                ${markdownPath},
                ${sourceSha("chunk-quote-markdown")},
                20,
                ${ownerUserId}
            )
            RETURNING id
        `;
        const baseRequest = {
            source_file: markdownPath,
            source_file_hash: sourceSha("chunk-quote-markdown"),
            embedding_provider: "voyage",
            embedding_model: "voyage-4",
            embedding_dimension: 1024,
            embedding_strategy: "standard",
            embedding_input_format: "heading_path_quote_text_v2",
            embedding_input_type: "document",
            embedding_file: "chapter.md.embeddings.bin",
            embedding_format: "float32le",
            chunk_count: 1,
            chunks: [
                {
                    chunk_index: 0,
                    heading_path: "Chunk Quote Book > Chapter",
                    start_seconds: null,
                    quote_kind: "exergue",
                    quote_attribution: "Joë BOUSQUET",
                    content: "> Il y a une nuit dans la nuit.\n>\n> — Joë BOUSQUET",
                    content_token_count: 12,
                    embedding: Array.from({ length: 1024 }, () => 0),
                },
            ],
        };
        const request = chunkSync.validateContentChunkSyncRequest(baseRequest).request;
        const first = await chunkSync.syncContentChunks(tx, { request });
        const [row] = await tx`
            SELECT quote_kind, quote_attribution
              FROM content_chunks
             WHERE content_node_id = ${node.id}
        `;

        assert.equal(first.inserted, 1);
        assert.deepEqual(row, { quote_kind: "exergue", quote_attribution: "Joë BOUSQUET" });

        const unchanged = await chunkSync.syncContentChunks(tx, { request });
        assert.equal(unchanged.unchanged, true);

        const changed = chunkSync.validateContentChunkSyncRequest({
            ...baseRequest,
            chunks: [{ ...baseRequest.chunks[0], quote_attribution: "Autre auteur" }],
        }).request;
        const resynced = await chunkSync.syncContentChunks(tx, { request: changed });
        const [updated] = await tx`
            SELECT quote_kind, quote_attribution
              FROM content_chunks
             WHERE content_node_id = ${node.id}
        `;

        assert.equal(resynced.unchanged, false);
        assert.deepEqual(updated, { quote_kind: "exergue", quote_attribution: "Autre auteur" });
    });
});

test(
    "plan_import_tasks inserts parents and children and preserves succeeded tasks",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const ownerUserId = await createUser(tx, "plan-tasks");
            const created = await createImport(tx, { ownerUserId, sha: sourceSha("plan-tasks") });
            const stage = await stageId(tx, created.id, "embeddings");

            const [planned] = await tx.unsafe(
                `SELECT plan_import_tasks(
                _stage_id => $1::bigint,
                _tasks => $2::jsonb
            ) AS count`,
                [
                    stage,
                    tx.json([
                        { position: 0, title: "a.md", cache_key: "markdown/a.md", state: "pending" },
                        {
                            position: 1,
                            title: "a.md [batch 1/1]",
                            cache_key: "sha256:aaaa",
                            parent_position: 0,
                            state: "pending",
                        },
                        {
                            position: 2,
                            title: "b.md",
                            cache_key: "markdown/b.md",
                            state: "succeeded",
                            result: { path: "b.md" },
                        },
                    ]),
                ],
            );

            assert.equal(planned.count, 3);

            const tasks = await tx`
            SELECT id::text AS id, parent_task_id::text AS parent_task_id,
                   position, title, state, cache_key, result
              FROM import_tasks
             WHERE stage_id = ${stage}::bigint
             ORDER BY position
        `;

            assert.equal(tasks.length, 3);
            assert.equal(tasks[0].state, "pending");
            assert.equal(tasks[1].parent_task_id, tasks[0].id);
            assert.equal(tasks[2].state, "succeeded");
            assert.deepEqual(tasks[2].result, { path: "b.md" });

            await finishTask(tx, stage, 0, "a.md", { result: { path: "a.md", cache_hit: false } });

            const [replanned] = await tx.unsafe(
                `SELECT plan_import_tasks(
                _stage_id => $1::bigint,
                _tasks => $2::jsonb
            ) AS count`,
                [
                    stage,
                    tx.json([
                        { position: 0, title: "a.md", cache_key: "markdown/a.md", state: "pending" },
                        {
                            position: 1,
                            title: "a.md [batch 1/1]",
                            cache_key: "sha256:aaaa",
                            parent_position: 0,
                            state: "pending",
                        },
                    ]),
                ],
            );
            assert.equal(replanned.count, 2);

            const [kept] = await tx`
            SELECT state, result
              FROM import_tasks
             WHERE stage_id = ${stage}::bigint
               AND position = 0
        `;
            assert.equal(kept.state, "succeeded");
            assert.deepEqual(kept.result, { path: "a.md", cache_hit: false });

            await tx.unsafe(
                `SELECT plan_import_tasks(
                _stage_id => $1::bigint,
                _tasks => $2::jsonb
            )`,
                [
                    stage,
                    tx.json([
                        {
                            position: 0,
                            title: "a.md",
                            cache_key: "markdown/a.md",
                            state: "pending",
                            force_pending: true,
                        },
                    ]),
                ],
            );

            const [reset] = await tx`
            SELECT state, result
              FROM import_tasks
             WHERE stage_id = ${stage}::bigint
               AND position = 0
        `;
            assert.equal(reset.state, "pending");
            assert.deepEqual(reset.result, {});

            const [paused] = await tx.unsafe(
                "SELECT pause_import_task(_stage_id => $1::bigint, _position => 1) AS data",
                [stage],
            );
            assert.equal(paused.data.ok, true);
            assert.equal(paused.data.state, "paused");

            const [pausedRow] = await tx`
            SELECT state
              FROM import_tasks
             WHERE stage_id = ${stage}::bigint
               AND position = 1
        `;
            assert.equal(pausedRow.state, "paused");
        });
    },
);

test(
    "start_import_stage_batch creates child jobs and records the stage cache and batch",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const ownerUserId = await createUser(tx, "stage-batch");
            const created = await createImport(tx, { ownerUserId, sha: sourceSha("stage-batch") });
            const stage = await stageId(tx, created.id, "embeddings");

            await startStage(tx, created.id, "embeddings");
            const batchKey = `import:${created.id}:embeddings:0`;

            const [first] = await tx.unsafe(
                `SELECT start_import_stage_batch(
                _import_id => $1::bigint,
                _stage => $2::text,
                _batch_key => $3::text,
                _cache_key => $4::text,
                _artifact_prefix => $5::text,
                _job_kind => $6::text,
                _job_queue => $7::text,
                _jobs => $8::jsonb,
                _finalize_kind => $9::text,
                _finalize_queue => $10::text,
                _finalize_payload => $11::jsonb,
                _cancel_pending_on_failure => $12::boolean
            ) AS data`,
                [
                    created.id,
                    "embeddings",
                    batchKey,
                    `sha256:${"d".repeat(64)}`,
                    `cache/prefix/${"d".repeat(64)}/`,
                    "import.embeddings.batch",
                    "import",
                    tx.json([{ importId: String(created.id), stage: "embeddings", position: 0, path: "a.md" }]),
                    "import.embeddings.finalize",
                    "import",
                    tx.json({ importId: String(created.id), stage: "embeddings" }),
                    true,
                ],
            );

            assert.equal(first.data.ok, true);
            assert.equal(first.data.batch.state, "running");
            assert.equal(first.data.batch.created, true);
            assert.equal(first.data.stage.cache_key, `sha256:${"d".repeat(64)}`);
            assert.equal(first.data.stage.artifact_prefix, `cache/prefix/${"d".repeat(64)}/`);

            const [stageRow] = await tx`
            SELECT cache_key, artifact_prefix, batch_id::text AS batch_id
              FROM import_stages
             WHERE id = ${stage}::bigint
        `;
            assert.equal(stageRow.cache_key, `sha256:${"d".repeat(64)}`);
            assert.equal(stageRow.artifact_prefix, `cache/prefix/${"d".repeat(64)}/`);
            assert.equal(stageRow.batch_id, first.data.batch.id);

            const jobs = await tx`
            SELECT id::text AS id, kind, queue, batch_id::text AS batch_id, payload
              FROM jobs
             WHERE batch_id = ${first.data.batch.id}::bigint
        `;
            assert.equal(jobs.length, 1);
            assert.equal(jobs[0].kind, "import.embeddings.batch");
            assert.equal(jobs[0].queue, "import");
            assert.deepEqual(jobs[0].payload, {
                importId: String(created.id),
                stage: "embeddings",
                position: 0,
                path: "a.md",
            });

            const [again] = await tx.unsafe(
                `SELECT start_import_stage_batch(
                _import_id => $1::bigint,
                _stage => $2::text,
                _batch_key => $3::text,
                _cache_key => $4::text,
                _artifact_prefix => $5::text,
                _job_kind => $6::text,
                _job_queue => $7::text,
                _jobs => $8::jsonb,
                _finalize_kind => $9::text,
                _finalize_queue => $10::text,
                _finalize_payload => $11::jsonb,
                _cancel_pending_on_failure => $12::boolean
            ) AS data`,
                [
                    created.id,
                    "embeddings",
                    batchKey,
                    `sha256:${"e".repeat(64)}`,
                    `cache/prefix/${"e".repeat(64)}/`,
                    "import.embeddings.batch",
                    "import",
                    tx.json([]),
                    "import.embeddings.finalize",
                    "import",
                    tx.json({ importId: String(created.id), stage: "embeddings" }),
                    true,
                ],
            );

            assert.equal(again.data.batch.id, first.data.batch.id);
            assert.equal(again.data.batch.created, false);

            const [jobCount] = await tx`
            SELECT count(*)::int AS n
              FROM jobs
             WHERE batch_id = ${first.data.batch.id}::bigint
        `;
            assert.equal(jobCount.n, 1);
        });
    },
);

test("rerun is refused while a batch child or finalizer job is active", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "rerun-batch-guard");
        const created = await createImport(tx, { ownerUserId, sha: sourceSha("rerun-batch-guard") });
        const stages = ["metadata", "markdown", "chunks", "embeddings", "index"];
        await startStage(tx, created.id, "embeddings");

        await tx.unsafe(
            `SELECT start_import_stage_batch(
                _import_id => $1::bigint,
                _stage => $2::text,
                _batch_key => $3::text,
                _cache_key => $4::text,
                _artifact_prefix => $5::text,
                _job_kind => $6::text,
                _job_queue => $7::text,
                _jobs => $8::jsonb,
                _finalize_kind => $9::text,
                _finalize_queue => $10::text,
                _finalize_payload => $11::jsonb
            )`,
            [
                created.id,
                "embeddings",
                `import:${created.id}:embeddings:0`,
                `sha256:${"1".repeat(64)}`,
                `cache/prefix/${"1".repeat(64)}/`,
                "import.embeddings.batch",
                "import",
                tx.json([{ importId: String(created.id), stage: "embeddings", position: 0, path: "a.md" }]),
                "import.embeddings.finalize",
                "import",
                tx.json({ importId: String(created.id), stage: "embeddings" }),
            ],
        );

        const refusedChild = await rerunImport(tx, created.id, "metadata", stages);
        assert.equal(refusedChild.ok, false);
        assert.equal(refusedChild.reason, "import_has_active_job");

        const [child] = await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text, _queue => $2::text)", [
            "test-worker",
            "import",
        ]);
        await tx.unsafe(
            "SELECT complete_job(_id => $1::bigint, _worker_id => $2::text, _attempts => $3::int, _result => $4::jsonb)",
            [child.id, "test-worker", child.attempts, tx.json({})],
        );

        const refusedFinalizer = await rerunImport(tx, created.id, "metadata", stages);
        assert.equal(refusedFinalizer.ok, false);
        assert.equal(refusedFinalizer.reason, "import_has_active_job");

        const [finalizer] = await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text, _queue => $2::text)", [
            "test-worker",
            "import",
        ]);
        assert.equal(finalizer.kind, "import.embeddings.finalize");
        await tx.unsafe(
            "SELECT complete_job(_id => $1::bigint, _worker_id => $2::text, _attempts => $3::int, _result => $4::jsonb)",
            [finalizer.id, "test-worker", finalizer.attempts, tx.json({})],
        );

        const allowed = await rerunImport(tx, created.id, "metadata", stages);
        assert.equal(allowed.ok, true);
    });
});

async function createLegacyImportSchema(tx) {
    const schema = `import_migration_${generateNanoid()}`;

    await tx.unsafe(`CREATE SCHEMA ${schema}`);
    await tx.unsafe(`
        CREATE TABLE ${schema}.jobs (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            state TEXT NOT NULL DEFAULT 'pending',
            payload JSONB NOT NULL DEFAULT '{}'::jsonb
        );
        CREATE TABLE ${schema}.imports (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            state TEXT NOT NULL DEFAULT 'pending',
            pause_at_stage TEXT,
            toc_review_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            markdown_clean_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            llm_batch_enabled BOOLEAN NOT NULL DEFAULT FALSE,
            CONSTRAINT imports_pause_at_stage_check
                CHECK (pause_at_stage IS NULL OR pause_at_stage IN (
                    'metadata', 'toc_review', 'markdown', 'markdown_clean', 'chunks', 'embeddings', 'index'
                ))
        );
        CREATE TABLE ${schema}.import_stages (
            id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            import_id BIGINT NOT NULL REFERENCES ${schema}.imports(id) ON DELETE CASCADE,
            stage TEXT NOT NULL,
            position SMALLINT NOT NULL,
            state TEXT NOT NULL DEFAULT 'pending',
            cache_key TEXT,
            artifact_prefix TEXT,
            result JSONB NOT NULL DEFAULT '{}'::jsonb,
            CONSTRAINT import_stages_stage_check CHECK (stage IN (
                'metadata', 'toc_review', 'markdown', 'markdown_clean', 'chunks', 'embeddings', 'index'
            )),
            CONSTRAINT import_stages_position_check CHECK (position BETWEEN 1 AND 7),
            CONSTRAINT import_stages_import_stage_key UNIQUE (import_id, stage),
            CONSTRAINT import_stages_import_position_key UNIQUE (import_id, position)
        );
    `);
    await tx.unsafe(`SET LOCAL search_path TO ${schema}, public`);

    return schema;
}

async function insertLegacyStage(
    tx,
    { importId, stage, position, state, cacheKey = null, prefix = null, result = {} },
) {
    await tx.unsafe(
        `INSERT INTO import_stages (import_id, stage, position, state, cache_key, artifact_prefix, result)
         VALUES ($1::bigint, $2::text, $3::smallint, $4::text, $5::text, $6::text, $7::jsonb)`,
        [importId, stage, position, state, cacheKey, prefix, tx.json(result)],
    );
}

test("migration 00070 removes the two stages and protects cleaned books", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const schema = await createLegacyImportSchema(tx);
        const legacyImport = async (pauseAt, { markdownCleanEnabled = true } = {}) => {
            const [row] = await tx.unsafe(
                `INSERT INTO imports (pause_at_stage, markdown_clean_enabled)
                 VALUES ($1::text, $2::boolean)
                 RETURNING id::text AS id`,
                [pauseAt, markdownCleanEnabled],
            );

            return row.id;
        };
        const cleanedImport = await legacyImport("markdown_clean");
        const disabledImport = await legacyImport("toc_review", { markdownCleanEnabled: false });
        const otherImport = await legacyImport("markdown");

        const legacyStages = [
            ["metadata", 1],
            ["toc_review", 2],
            ["markdown", 3],
            ["markdown_clean", 4],
            ["chunks", 5],
            ["embeddings", 6],
            ["index", 7],
        ];

        for (const [stage, position] of legacyStages) {
            await insertLegacyStage(tx, {
                importId: cleanedImport,
                stage,
                position,
                state: "succeeded",
                cacheKey: `${stage}-key`,
                prefix: `cache/${stage}/`,
            });
            await insertLegacyStage(tx, {
                importId: disabledImport,
                stage,
                position,
                state: stage === "toc_review" || stage === "markdown_clean" ? "skipped" : "succeeded",
                cacheKey: `${stage}-key`,
                prefix: `cache/${stage}/`,
                result: stage === "toc_review" || stage === "markdown_clean" ? { reason: "option_disabled" } : {},
            });
            await insertLegacyStage(tx, {
                importId: otherImport,
                stage,
                position,
                state: "succeeded",
                cacheKey: `${stage}-key`,
                prefix: `cache/${stage}/`,
            });
        }

        await tx.unsafe(MIGRATION_00070_SQL);

        const droppedColumns = await tx`
            SELECT column_name
              FROM information_schema.columns
             WHERE table_schema = ${schema}
               AND table_name = 'imports'
               AND column_name IN ('toc_review_enabled', 'markdown_clean_enabled', 'llm_batch_enabled')
        `;
        assert.deepEqual(
            droppedColumns.map((row) => row.column_name),
            [],
        );

        const constraints = await tx`
            SELECT conname
              FROM pg_constraint
              JOIN pg_namespace n ON n.oid = connamespace
             WHERE n.nspname = ${schema}
               AND conname IN (
                   'imports_pause_at_stage_check',
                   'import_stages_stage_check',
                   'import_stages_position_check',
                   'import_stages_import_position_key'
               )
             ORDER BY conname
        `;
        assert.deepEqual(
            constraints.map((row) => row.conname),
            [
                "import_stages_import_position_key",
                "import_stages_position_check",
                "import_stages_stage_check",
                "imports_pause_at_stage_check",
            ],
        );

        const stages = (importId) =>
            tx`
                SELECT stage, position, state, cache_key, artifact_prefix
                  FROM import_stages
                 WHERE import_id = ${importId}::bigint
                 ORDER BY position
            `;

        const cleanedStages = await stages(cleanedImport);
        assert.deepEqual(
            cleanedStages.map((row) => [row.stage, row.position, row.state]),
            [
                ["metadata", 1, "succeeded"],
                ["markdown", 2, "succeeded"],
                ["chunks", 3, "succeeded"],
                ["embeddings", 4, "succeeded"],
                ["index", 5, "succeeded"],
            ],
        );
        const cleanedMarkdown = cleanedStages.find((row) => row.stage === "markdown");
        assert.equal(cleanedMarkdown.cache_key, null);
        assert.equal(cleanedMarkdown.artifact_prefix, null);

        const disabledStages = await stages(disabledImport);
        assert.equal(disabledStages.length, 5);
        const disabledMarkdown = disabledStages.find((row) => row.stage === "markdown");
        assert.equal(disabledMarkdown.cache_key, "markdown-key");
        assert.equal(disabledMarkdown.artifact_prefix, "cache/markdown/");

        const pauses = await tx`
            SELECT id::text AS id, pause_at_stage
              FROM imports
             ORDER BY id
        `;
        const pauseById = new Map(pauses.map((row) => [row.id, row.pause_at_stage]));
        assert.equal(pauseById.get(cleanedImport), null);
        assert.equal(pauseById.get(disabledImport), null);
        assert.equal(pauseById.get(otherImport), "markdown");
    });
});

test("migration 00070 stops when an import job is active", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const schema = await createLegacyImportSchema(tx);

        await tx.unsafe(`INSERT INTO jobs (state, payload) VALUES ('pending', $1::jsonb)`, [
            tx.json({ importId: "1", stage: "metadata" }),
        ]);

        await assert.rejects(
            () =>
                tx.savepoint(async (sp) => {
                    await sp.unsafe(MIGRATION_00070_SQL);
                }),
            /Cannot remove import stages while an import job is active/,
        );

        const [columns] = await tx`
            SELECT count(*)::int AS count
              FROM information_schema.columns
             WHERE table_schema = ${schema}
               AND table_name = 'imports'
               AND column_name = 'toc_review_enabled'
        `;
        assert.equal(columns.count, 1);
    });
});

test("rerun refuses a cleaned book from chunks and allows metadata and markdown", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "rerun-cleaned");
        const created = await createImport(tx, { ownerUserId, sha: sourceSha("rerun-cleaned") });
        const stages = ["metadata", "markdown", "chunks", "embeddings", "index"];

        await startStage(tx, created.id, "metadata");
        await completeStage(tx, created.id, "metadata", {
            handledStages: ["metadata"],
            title: "Cleaned Book",
            titleSlug: "cleaned-book",
            rootSlug: `${created.root_nanoid}-cleaned-book`,
        });
        await startStage(tx, created.id, "markdown");
        await completeStage(tx, created.id, "markdown", { handledStages: ["metadata"] });

        await tx`
            UPDATE import_stages
               SET cache_key = NULL,
                   artifact_prefix = NULL
             WHERE import_id = ${created.id}::bigint
               AND stage = 'markdown'
        `;

        const refused = await rerunImport(tx, created.id, "chunks", stages);
        assert.equal(refused.ok, false);
        assert.equal(refused.reason, "previous_stage_incomplete");

        const allowedMarkdown = await rerunImport(tx, created.id, "markdown", stages);
        assert.equal(allowedMarkdown.ok, true);
        assert.equal(allowedMarkdown.next_stage, "markdown");

        await tx`
            UPDATE jobs
               SET state = 'failed'
             WHERE payload->>'importId' = ${created.id}
               AND state IN ('pending', 'running')
        `;
        const allowedMetadata = await rerunImport(tx, created.id, "metadata", stages);
        assert.equal(allowedMetadata.ok, true);
        assert.equal(allowedMetadata.next_stage, "metadata");
    });
});

test("the page data shows the progress of a stage, and a new start clears it", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "stage-progress");
        const created = await createImport(tx, { ownerUserId, sha: sourceSha("stage-progress") });
        const progress = { step: "pages", done: 12, total: 354 };
        const readProgress = async () => {
            const [row] = await tx`SELECT get_import_page_data(_import_id => ${created.id}::bigint) AS data`;
            return row.data.stages[0].progress;
        };

        await startStage(tx, created.id, "metadata");
        await tx`
            UPDATE import_stages
               SET progress = ${tx.json(progress)}
             WHERE import_id = ${created.id}::bigint
               AND stage = 'metadata'
        `;
        assert.deepEqual(await readProgress(), progress);

        await startStage(tx, created.id, "metadata");
        assert.equal(await readProgress(), null);
    });
});

const ALL_STAGES = ["metadata", "markdown", "chunks", "embeddings", "index"];

async function removeTestLimits(tx, importId) {
    const [row] = await tx.unsafe(
        `SELECT remove_import_test_limits(
            _import_id => $1::bigint,
            _handled_stages => $2::text[]
        ) AS data`,
        [importId, ALL_STAGES],
    );

    return row.data;
}

async function readTestLimits(tx, importId) {
    const [row] = await tx`
        SELECT max_documents,
               max_chunks_per_document
          FROM imports
         WHERE id = ${importId}::bigint
    `;

    return [row.max_documents, row.max_chunks_per_document];
}

// Creates an import whose given stages are finished, without a waiting job.
async function createLimitedImport(tx, name, { succeeded = ALL_STAGES, ...limits }) {
    const ownerUserId = await createUser(tx, name);
    const created = await createImport(tx, { ownerUserId, sha: sourceSha(name), ...limits });

    await tx`
        UPDATE import_stages
           SET state = 'succeeded',
               cache_key = 'key',
               artifact_prefix = 'prefix/'
         WHERE import_id = ${created.id}::bigint
           AND stage = ANY(${succeeded}::text[])
    `;
    await tx`DELETE FROM jobs WHERE payload->>'importId' = ${String(created.id)}`;

    return created;
}

test("removing the test limits reruns from the first stage that they changed", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const cases = [
            { name: "limits-both", maxDocuments: 4, maxChunksPerDocument: 8, expected: "markdown" },
            { name: "limits-documents", maxDocuments: 4, expected: "markdown" },
            { name: "limits-chunks", maxChunksPerDocument: 8, expected: "chunks" },
            { name: "limits-no-metadata", maxDocuments: 4, succeeded: [], expected: "metadata" },
            { name: "limits-no-markdown", maxChunksPerDocument: 8, succeeded: ["metadata"], expected: "markdown" },
        ];

        for (const { name, expected, ...options } of cases) {
            const created = await createLimitedImport(tx, name, options);
            const result = await removeTestLimits(tx, created.id);

            assert.equal(result.ok, true, name);
            assert.equal(result.from_stage, expected, name);
            assert.equal(result.next_stage, expected, name);
            assert.deepEqual(await readTestLimits(tx, created.id), [null, null], name);
        }
    });
});

test("a refused rerun keeps the test limits", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const created = await createLimitedImport(tx, "limits-active-job", { maxDocuments: 4 });

        await rerunImport(tx, created.id, "index", ALL_STAGES);

        const refused = await removeTestLimits(tx, created.id);
        assert.deepEqual([refused.ok, refused.reason], [false, "import_has_active_job"]);
        assert.deepEqual(await readTestLimits(tx, created.id), [4, null]);

        const full = await createLimitedImport(tx, "limits-none", {});
        assert.equal((await removeTestLimits(tx, full.id)).reason, "import_not_partial");
        assert.equal((await removeTestLimits(tx, "999999999")).reason, "import_not_found");
    });
});

const VIDEO_URL = "https://www.youtube.com/watch?v=ZKiqvj-qrK8";

async function createVideoImport(tx, { ownerUserId, sha, pauseAtStage = null }) {
    const [row] = await tx.unsafe(
        `SELECT create_import_with_stages_and_first_job(
            _import_id => nextval(pg_get_serial_sequence('imports', 'id')),
            _owner_user_id => $1::text,
            _source_file_name => NULL,
            _source_content_type => NULL,
            _source_byte_size => NULL,
            _source_sha256 => $2::text,
            _source_object_key => NULL,
            _pause_at_stage => $3::text,
            _source_url => $4::text
        ) AS data`,
        [ownerUserId, sha, pauseAtStage, VIDEO_URL],
    );

    return row.data;
}

async function completeVideoMetadata(tx, importId, { conflict = null, isConfirmationRequired = true } = {}) {
    await startStage(tx, importId, "metadata");

    const [row] = await tx.unsafe(
        `SELECT complete_import_stage_and_enqueue_next(
            _import_id => $1::bigint,
            _stage => 'metadata',
            _cache_key => 'sha256:metadata',
            _artifact_prefix => 'cache/metadata/',
            _handled_stages => $2::text[],
            _title => 'Video',
            _title_slug => 'video',
            _root_slug => 'aaaaaaaaaa-video',
            _slug_conflict_root_nanoid => $3::text,
            _authors_confirmation_required => $4::boolean
        ) AS data`,
        [importId, ["metadata", "markdown"], conflict, isConfirmationRequired],
    );

    return row.data;
}

async function confirmImport(tx, importId, handledStages) {
    const [row] = await tx.unsafe(
        `SELECT confirm_import_slug(
            _import_id => $1::bigint,
            _handled_stages => $2::text[]
        ) AS data`,
        [importId, handledStages],
    );

    return row.data;
}

async function confirmAuthors(tx, importId, authors) {
    const [row] = await tx.unsafe(
        `SELECT confirm_import_authors(
            _import_id => $1::bigint,
            _authors => $2::text[],
            _handled_stages => $3::text[]
        ) AS data`,
        [importId, authors, ["metadata", "markdown"]],
    );

    return row.data;
}

test("a video import waits for its authors, then continues", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "video-authors");
        const created = await createVideoImport(tx, { ownerUserId, sha: sourceSha("video-authors") });

        assert.equal(created.source_url, VIDEO_URL);
        assert.equal(created.source_file_name, null);
        assert.equal(created.next_stage, "metadata");
        assert.equal((await confirmAuthors(tx, created.id, ["Name"])).reason, "import_has_active_job");

        const completed = await completeVideoMetadata(tx, created.id);
        assert.equal(completed.state, "waiting_confirmation");
        assert.equal(completed.authors_confirmation_required, true);
        assert.equal((await confirmAuthors(tx, created.id, [])).reason, "authors_required");

        const confirmed = await confirmAuthors(tx, created.id, ["First Name", "Second Name"]);
        assert.equal(confirmed.ok, true);
        assert.equal(confirmed.next_stage, "markdown");
        assert.deepEqual(confirmed.authors, ["First Name", "Second Name"]);

        const started = await startStage(tx, created.id, "markdown");
        assert.equal(started.import.source_url, VIDEO_URL);
        assert.deepEqual(started.import.confirmed_authors, ["First Name", "Second Name"]);
    });
});

test("a video import with known authors does not wait", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "video-known");
        const created = await createVideoImport(tx, { ownerUserId, sha: sourceSha("video-known") });
        const completed = await completeVideoMetadata(tx, created.id, { isConfirmationRequired: false });

        assert.equal(completed.next_stage, "markdown");
    });
});

test("a video import waits for the slug and for the authors", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "video-both");
        const first = await createVideoImport(tx, { ownerUserId, sha: sourceSha("video-both-1") });
        const second = await createVideoImport(tx, { ownerUserId, sha: sourceSha("video-both-2") });

        await completeVideoMetadata(tx, first.id, { conflict: "bbbbbbbbbb" });
        assert.equal((await confirmImport(tx, first.id, ["markdown"])).state, "waiting_confirmation");
        assert.equal((await confirmAuthors(tx, first.id, ["Name"])).next_stage, "markdown");

        await completeVideoMetadata(tx, second.id, { conflict: "bbbbbbbbbb" });
        assert.equal((await confirmAuthors(tx, second.id, ["Name"])).state, "waiting_confirmation");
        assert.equal((await confirmImport(tx, second.id, ["markdown"])).next_stage, "markdown");
    });
});

test(
    "a paused video import stores corrected authors and keeps them after a rerun",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const ownerUserId = await createUser(tx, "video-paused");
            const created = await createVideoImport(tx, {
                ownerUserId,
                sha: sourceSha("video-paused"),
                pauseAtStage: "markdown",
            });

            assert.equal(
                (await completeVideoMetadata(tx, created.id, { isConfirmationRequired: false })).state,
                "paused",
            );
            assert.equal((await confirmAuthors(tx, created.id, ["Right Name"])).state, "paused");

            await tx`UPDATE jobs SET state = 'succeeded' WHERE payload->>'importId' = ${created.id}`;
            assert.equal((await rerunImport(tx, created.id, "metadata", ["metadata", "markdown"])).ok, true);
            assert.equal((await completeVideoMetadata(tx, created.id)).next_stage, "markdown");
        });
    },
);

test("an import has a file or a URL, and only a video has editable authors", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const ownerUserId = await createUser(tx, "video-check");
        const file = await createImport(tx, { ownerUserId, sha: sourceSha("video-check") });

        assert.equal((await confirmAuthors(tx, file.id, ["Name"])).reason, "authors_not_editable");
        await assert.rejects(
            tx.savepoint(
                (nested) => nested`UPDATE imports SET source_url = ${VIDEO_URL} WHERE id = ${file.id}::bigint`,
            ),
            /imports_source_file_or_url_check/,
        );
    });
});

test(
    "a video import names the speakers by default, and a file import has no such choice",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            const ownerUserId = await createUser(tx, "video-speakers");
            const video = await createVideoImport(tx, { ownerUserId, sha: sourceSha("video-speakers") });
            const file = await createImport(tx, { ownerUserId, sha: sourceSha("file-speakers") });
            const [stored] = await tx`SELECT speaker_attribution FROM imports WHERE id = ${file.id}::bigint`;

            assert.equal(video.speaker_attribution, "text");
            assert.equal(stored.speaker_attribution, null);
            assert.equal((await startStage(tx, video.id, "metadata")).import.speaker_attribution, "text");
            await assert.rejects(
                tx.savepoint(
                    (nested) => nested`UPDATE imports SET speaker_attribution = 'audio' WHERE id = ${video.id}::bigint`,
                ),
                /imports_speaker_attribution_check/,
            );
        });
    },
);
