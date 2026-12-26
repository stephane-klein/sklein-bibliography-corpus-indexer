import assert from "node:assert/strict";
import test from "node:test";

const hasDatabase = Boolean(process.env.SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_POSTGRES_URL);
const { sql } = hasDatabase ? await import("../../src/lib/server/pg.js") : { sql: null };
const { enqueueJob } = hasDatabase ? await import("../../src/lib/server/jobs/enqueue.js") : { enqueueJob: null };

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

test.after(async () => {
    await sql?.end({ timeout: 5 });
});

test("enqueueJob inserts a pending job in the given transaction", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        const job = await enqueueJob("demo.wait", { seconds: 1 }, { db: tx, transientPayload: { secret: "token" } });

        assert.equal(job.kind, "demo.wait");
        assert.equal(job.state, "pending");
        assert.equal(job.attempts, 0);

        const [row] = await tx`
            SELECT payload, transient_payload, queue
            FROM jobs
            WHERE id = ${job.id}::bigint
        `;

        assert.deepEqual(row.payload, { seconds: 1 });
        assert.deepEqual(row.transient_payload, { secret: "token" });
        assert.equal(row.queue, "default");
    });
});

test("enqueueJob routes jobs to the queue for their kind", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;

        const mail = await enqueueJob("email.send", {}, { db: tx, transientPayload: { to: "a@example.com" } });
        const importJob = await enqueueJob("import.stage", {}, { db: tx });
        const pricing = await enqueueJob("pricing.refresh", {}, { db: tx });
        const stats = await enqueueJob("stats.daily", {}, { db: tx });

        assert.equal(mail.queue, "mail");
        assert.equal(importJob.queue, "import");
        assert.equal(pricing.queue, "pricing");
        assert.equal(stats.queue, "default");
    });
});

test("claim_job returns only a job from the requested queue", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;

        const mail = await enqueueJob("email.send", {}, { db: tx, transientPayload: { to: "a@example.com" } });
        const importJob = await enqueueJob("import.stage", {}, { db: tx });
        const pricing = await enqueueJob("pricing.refresh", {}, { db: tx });

        const [claimedMail] = await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text, _queue => $2::text)", [
            "test-mail-worker",
            "mail",
        ]);
        assert.equal(claimedMail.id, mail.id);

        const [claimedImport] = await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text, _queue => $2::text)", [
            "test-import-worker",
            "import",
        ]);
        assert.equal(claimedImport.id, importJob.id);

        const [claimedPricing] = await tx.unsafe(
            "SELECT * FROM claim_job(_worker_id => $1::text, _queue => $2::text)",
            ["test-pricing-worker", "pricing"],
        );
        assert.equal(claimedPricing.id, pricing.id);

        const [emptyMail] = await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text, _queue => $2::text)", [
            "test-mail-worker",
            "mail",
        ]);
        assert.equal(emptyMail?.id ?? null, null);
    });
});

test("claim_job claims a due job and sets the lock", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;

        const [job] = await tx`
            INSERT INTO jobs (
                kind,
                payload,
                run_at
            )
            VALUES (
                'test.claim',
                '{}'::jsonb,
                now() - interval '1 minute'
            )
            RETURNING id
        `;

        const [claimed] = await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text)", ["test-worker"]);

        assert.equal(claimed.id, job.id);
        assert.equal(claimed.state, "running");
        assert.equal(claimed.attempts, 1);
        assert.equal(claimed.locked_by, "test-worker");
        assert.notEqual(claimed.locked_at, null);
        assert.notEqual(claimed.started_at, null);
    });
});

test("fail_job marks the job failed when attempts are exhausted", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;

        const [job] = await tx`
            INSERT INTO jobs (
                kind,
                payload,
                transient_payload,
                max_attempts
            )
            VALUES (
                'test.fail',
                '{}'::jsonb,
                '{"secret":"token"}'::jsonb,
                1
            )
            RETURNING id
        `;

        const [claimed] = await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text)", ["test-worker"]);
        const [failed] = await tx.unsafe(
            `SELECT fail_job(
                _id => $1::bigint,
                _worker_id => $2::text,
                _attempts => $3::int,
                _error => $4::text,
                _retry_at => $5::timestamptz
            ) AS state`,
            [claimed.id, "test-worker", claimed.attempts, "boom", new Date("2026-11-27T10:01:00Z")],
        );

        assert.equal(failed.state, "failed");

        const [row] = await tx`
            SELECT state, last_error, finished_at, transient_payload
            FROM jobs
            WHERE id = ${job.id}::bigint
        `;

        assert.equal(row.state, "failed");
        assert.match(row.last_error, /boom/);
        assert.notEqual(row.finished_at, null);
        assert.deepEqual(row.transient_payload, {});
    });
});

test("scheduled tasks carry their queue into jobs", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;
        await tx`DELETE FROM scheduled_tasks`;

        await tx.unsafe(
            `SELECT register_scheduled_task(
                _name => $1::text,
                _kind => $2::text,
                _cron => $3::text,
                _timezone => $4::text,
                _payload => $5::jsonb,
                _next_run_at => $6::timestamptz,
                _queue => $7::text
            )`,
            [
                "test.pricing",
                "pricing.refresh",
                "30 3 * * *",
                "Europe/Paris",
                {},
                new Date("2026-12-24T02:30:00Z"),
                "pricing",
            ],
        );

        const expected = new Date("2026-12-24T02:30:00Z");
        const next = new Date("2026-12-25T02:30:00Z");
        const [job] = await tx.unsafe(
            `SELECT enqueue_due_scheduled_task(
                _name => $1::text,
                _expected_next_run_at => $2::timestamptz,
                _next_run_at => $3::timestamptz
            ) AS id`,
            ["test.pricing", expected, next],
        );

        const [row] = await tx`
            SELECT queue
            FROM jobs
            WHERE id = ${job.id}::bigint
        `;

        assert.equal(row.queue, "pricing");
    });
});

test("fail_job resets started_at for a retry", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;

        const [job] = await tx`
            INSERT INTO jobs (
                kind,
                transient_payload,
                max_attempts
            )
            VALUES (
                'test.retry',
                '{"secret":"token"}'::jsonb,
                2
            )
            RETURNING id
        `;

        const [claimed] = await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text)", ["test-worker"]);
        const [failed] = await tx.unsafe(
            `SELECT fail_job(
                _id => $1::bigint,
                _worker_id => $2::text,
                _attempts => $3::int,
                _error => $4::text,
                _retry_at => $5::timestamptz
            ) AS state`,
            [claimed.id, "test-worker", claimed.attempts, "boom", new Date("2026-11-27T10:01:00Z")],
        );

        assert.equal(failed.state, "pending");

        const [row] = await tx`
            SELECT started_at, locked_at, transient_payload
            FROM jobs
            WHERE id = ${job.id}::bigint
        `;

        assert.equal(row.started_at, null);
        assert.equal(row.locked_at, null);
        assert.deepEqual(row.transient_payload, { secret: "token" });
    });
});

test("complete_job rejects a stale attempt", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;

        await tx`
            INSERT INTO jobs (kind, transient_payload)
            VALUES ('test.complete', '{"secret":"token"}'::jsonb)
        `;

        const [claimed] = await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text)", ["test-worker"]);

        const [stale] = await tx.unsafe(
            `SELECT complete_job(
                _id => $1::bigint,
                _worker_id => $2::text,
                _attempts => $3::int,
                _result => $4::jsonb
            ) AS completed`,
            [claimed.id, "test-worker", claimed.attempts - 1, { ok: true }],
        );

        assert.equal(stale.completed, false);

        const [fresh] = await tx.unsafe(
            `SELECT complete_job(
                _id => $1::bigint,
                _worker_id => $2::text,
                _attempts => $3::int,
                _result => $4::jsonb
            ) AS completed`,
            [claimed.id, "test-worker", claimed.attempts, { ok: true }],
        );

        assert.equal(fresh.completed, true);

        const [row] = await tx`
            SELECT transient_payload
            FROM jobs
            WHERE id = ${claimed.id}::bigint
        `;

        assert.deepEqual(row.transient_payload, {});
    });
});

test("fail_job_permanently fails a running job before attempts are exhausted", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;

        const [job] = await tx`
            INSERT INTO jobs (
                kind,
                transient_payload,
                max_attempts
            )
            VALUES (
                'test.permanent',
                '{"secret":"token"}'::jsonb,
                5
            )
            RETURNING id
        `;

        const [claimed] = await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text)", ["test-worker"]);
        const [failed] = await tx.unsafe(
            `SELECT fail_job_permanently(
                _id => $1::bigint,
                _worker_id => $2::text,
                _attempts => $3::int,
                _error => $4::text
            ) AS state`,
            [claimed.id, "test-worker", claimed.attempts, "truncated response"],
        );

        assert.equal(failed.state, "failed");

        const [row] = await tx`
            SELECT state, attempts, last_error, finished_at, locked_at, locked_by, transient_payload
            FROM jobs
            WHERE id = ${job.id}::bigint
        `;

        assert.equal(row.state, "failed");
        assert.equal(row.attempts, 1);
        assert.match(row.last_error, /truncated response/);
        assert.notEqual(row.finished_at, null);
        assert.equal(row.locked_at, null);
        assert.equal(row.locked_by, null);
        assert.deepEqual(row.transient_payload, {});
    });
});

test("fail_job_permanently cancels pending batch siblings", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;
        await tx`DELETE FROM job_batches`;

        const batch = await enqueueTestBatch(tx, {
            key: "test-permanent-batch",
            payloads: [{ n: 1 }, { n: 2 }],
        });
        const failed = await claimTestJob(tx, "import", "worker-a");

        await tx.unsafe(
            `SELECT fail_job_permanently(
                _id => $1::bigint,
                _worker_id => $2::text,
                _attempts => $3::int,
                _error => $4::text
            ) AS state`,
            [failed.id, "worker-a", failed.attempts, "truncated response"],
        );

        const jobs = await tx`
            SELECT state, last_error
            FROM jobs
            WHERE batch_id = ${batch.id}::bigint
            ORDER BY id
        `;

        assert.equal(jobs[0].state, "failed");
        assert.match(jobs[0].last_error, /truncated response/);
        assert.equal(jobs[1].state, "failed");
        assert.match(jobs[1].last_error, /cancelled because a batch sibling failed/);

        const [after] = await tx.unsafe("SELECT get_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);
        assert.equal(after.data.state, "finalizing");
        assert.equal(after.data.result.failed, 2);
    });
});

test("stop_job marks a running job failed", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;

        const [job] = await tx`
            INSERT INTO jobs (kind, transient_payload)
            VALUES ('test.stop', '{"secret":"token"}'::jsonb)
            RETURNING id
        `;

        await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text)", ["test-worker"]);

        const [stopped] = await tx.unsafe("SELECT stop_job(_id => $1::bigint) AS state", [job.id]);

        assert.equal(stopped.state, "failed");

        const [row] = await tx`
            SELECT state, last_error, locked_at, transient_payload
            FROM jobs
            WHERE id = ${job.id}::bigint
        `;

        assert.equal(row.state, "failed");
        assert.match(row.last_error, /stopped/);
        assert.equal(row.locked_at, null);
        assert.deepEqual(row.transient_payload, {});
    });
});

test("requeue_expired_jobs releases a job whose heartbeat stopped", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;

        const [job] = await tx`
            INSERT INTO jobs (
                kind,
                payload,
                transient_payload
            )
            VALUES (
                'test.requeue',
                '{}'::jsonb,
                '{"secret":"token"}'::jsonb
            )
            RETURNING id
        `;

        await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text)", ["test-worker"]);
        await tx`UPDATE jobs SET locked_at = now() - interval '10 minutes' WHERE id = ${job.id}::bigint`;

        const rows = await tx.unsafe(
            `SELECT id, state
             FROM requeue_expired_jobs(
                 _locked_before => now() - interval '1 minute'
             )`,
        );

        assert.equal(rows.length, 1);
        assert.equal(rows[0].state, "pending");

        const [row] = await tx`
            SELECT state, attempts, started_at, locked_at, transient_payload
            FROM jobs
            WHERE id = ${job.id}::bigint
        `;

        assert.equal(row.state, "pending");
        assert.equal(row.attempts, 1);
        assert.equal(row.started_at, null);
        assert.equal(row.locked_at, null);
        assert.deepEqual(row.transient_payload, { secret: "token" });
    });
});

test(
    "requeue_expired_jobs clears the transient payload when attempts are exhausted",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            await tx`DELETE FROM jobs`;

            const [job] = await tx`
                INSERT INTO jobs (
                    kind,
                    transient_payload,
                    max_attempts
                )
                VALUES (
                    'test.requeue_failed',
                    '{"secret":"token"}'::jsonb,
                    1
                )
                RETURNING id
            `;

            await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text)", ["test-worker"]);
            await tx`UPDATE jobs SET locked_at = now() - interval '10 minutes' WHERE id = ${job.id}::bigint`;

            const rows = await tx.unsafe(
                `SELECT id, state
                 FROM requeue_expired_jobs(
                     _locked_before => now() - interval '1 minute'
                 )`,
            );

            assert.equal(rows.length, 1);
            assert.equal(rows[0].state, "failed");

            const [row] = await tx`
                SELECT state, transient_payload
                FROM jobs
                WHERE id = ${job.id}::bigint
            `;

            assert.equal(row.state, "failed");
            assert.deepEqual(row.transient_payload, {});
        });
    },
);

test("enqueue_due_scheduled_task inserts one occurrence per compare-and-swap", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;
        await tx`DELETE FROM scheduled_tasks`;

        await tx`
            INSERT INTO scheduled_tasks (
                name,
                kind,
                cron,
                timezone,
                payload,
                next_run_at
            )
            VALUES (
                'test.schedule',
                'test.schedule',
                '* * * * *',
                'UTC',
                '{}'::jsonb,
                '2026-11-27T10:00:00Z'
            )
        `;

        const expected = new Date("2026-11-27T10:00:00Z");
        const next = new Date("2026-11-27T10:01:00Z");
        const [first] = await tx.unsafe(
            `SELECT enqueue_due_scheduled_task(
                _name => $1::text,
                _expected_next_run_at => $2::timestamptz,
                _next_run_at => $3::timestamptz
            ) AS id`,
            ["test.schedule", expected, next],
        );

        assert.ok(first.id);

        const [second] = await tx.unsafe(
            `SELECT enqueue_due_scheduled_task(
                _name => $1::text,
                _expected_next_run_at => $2::timestamptz,
                _next_run_at => $3::timestamptz
            ) AS id`,
            ["test.schedule", expected, new Date("2026-11-27T10:02:00Z")],
        );

        assert.equal(second?.id ?? null, null);

        const [count] = await tx`
            SELECT count(*)::int AS n
            FROM jobs
            WHERE kind = 'test.schedule'
        `;
        const [schedule] = await tx`
            SELECT next_run_at
            FROM scheduled_tasks
            WHERE name = 'test.schedule'
        `;

        assert.equal(count.n, 1);
        assert.equal(schedule.next_run_at.toISOString(), "2026-11-27T10:01:00.000Z");
    });
});

async function enqueueTestBatch(
    tx,
    { key = null, payloads, queue = "import", finalizeQueue = "mail", cancelOnFailure = true } = {},
) {
    const [row] = await tx.unsafe(
        `SELECT enqueue_job_batch(
            _batch_key => $1::text,
            _kind => $2::text,
            _queue => $3::text,
            _jobs => $4::jsonb,
            _finalize_kind => $5::text,
            _finalize_queue => $6::text,
            _finalize_payload => $7::jsonb,
            _cancel_pending_on_failure => $8::boolean
        ) AS data`,
        [
            key,
            "test.worker",
            queue,
            tx.json(payloads),
            "test.finalize",
            finalizeQueue,
            tx.json({ stage: "test" }),
            cancelOnFailure,
        ],
    );

    return row.data;
}

async function claimTestJob(tx, queue, workerId) {
    const [job] = await tx.unsafe("SELECT * FROM claim_job(_worker_id => $1::text, _queue => $2::text)", [
        workerId,
        queue,
    ]);

    return job;
}

test(
    "enqueue_job_batch creates child jobs atomically and is idempotent by batch key",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            await tx`DELETE FROM jobs`;
            await tx`DELETE FROM job_batches`;

            const first = await enqueueTestBatch(tx, {
                key: "test-idempotent-batch",
                payloads: [{ path: "a.md" }, { path: "b.md" }],
            });

            assert.equal(first.created, true);
            assert.equal(first.state, "running");
            assert.equal(first.job_ids.length, 2);
            assert.equal(first.finalize_job_id, null);

            const again = await enqueueTestBatch(tx, {
                key: "test-idempotent-batch",
                payloads: [{ path: "a.md" }, { path: "b.md" }],
            });

            assert.equal(again.created, false);
            assert.equal(again.id, first.id);
            assert.equal(again.job_ids.length, 2);

            const jobs = await tx`
            SELECT id::text AS id, kind, queue, state, payload, batch_id::text AS batch_id
              FROM jobs
             WHERE batch_id = ${first.id}::bigint
             ORDER BY id
        `;

            assert.equal(jobs.length, 2);
            assert.equal(jobs[0].kind, "test.worker");
            assert.equal(jobs[0].queue, "import");
            assert.equal(jobs[0].state, "pending");
            assert.equal(jobs[0].batch_id, first.id);
            assert.deepEqual(jobs[0].payload, { path: "a.md" });
            assert.deepEqual(jobs[1].payload, { path: "b.md" });
        });
    },
);

test(
    "the last child completion enqueues one finalizer and its completion settles the batch",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            await tx`DELETE FROM jobs`;
            await tx`DELETE FROM job_batches`;

            const batch = await enqueueTestBatch(tx, {
                key: "test-finalize-once",
                payloads: [{ n: 1 }, { n: 2 }],
            });

            const first = await claimTestJob(tx, "import", "worker-a");
            const second = await claimTestJob(tx, "import", "worker-b");

            await tx.unsafe(
                "SELECT complete_job(_id => $1::bigint, _worker_id => $2::text, _attempts => $3::int, _result => $4::jsonb)",
                [first.id, "worker-a", first.attempts, tx.json({ ok: 1 })],
            );

            const [afterFirst] = await tx.unsafe("SELECT get_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);
            assert.equal(afterFirst.data.state, "running");
            assert.equal(afterFirst.data.finalize_job_id, null);

            await tx.unsafe(
                "SELECT complete_job(_id => $1::bigint, _worker_id => $2::text, _attempts => $3::int, _result => $4::jsonb)",
                [second.id, "worker-b", second.attempts, tx.json({ ok: 2 })],
            );

            const [afterSecond] = await tx.unsafe("SELECT get_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);
            assert.equal(afterSecond.data.state, "finalizing");
            assert.equal(afterSecond.data.result.succeeded, 2);
            assert.equal(afterSecond.data.result.failed, 0);
            assert.match(afterSecond.data.finalize_job_id, /^\d+$/);

            const [finalizer] = await tx`
            SELECT id, kind, queue, state, payload
              FROM jobs
             WHERE id = ${afterSecond.data.finalize_job_id}::bigint
        `;

            assert.equal(finalizer.kind, "test.finalize");
            assert.equal(finalizer.queue, "mail");
            assert.equal(finalizer.state, "pending");
            assert.deepEqual(finalizer.payload, { stage: "test", batchId: batch.id });

            const claimedFinalizer = await claimTestJob(tx, "mail", "worker-finalizer");
            await tx.unsafe(
                "SELECT complete_job(_id => $1::bigint, _worker_id => $2::text, _attempts => $3::int, _result => $4::jsonb)",
                [claimedFinalizer.id, "worker-finalizer", claimedFinalizer.attempts, tx.json({ done: true })],
            );

            const [finalBatch] = await tx.unsafe("SELECT get_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);
            assert.equal(finalBatch.data.state, "succeeded");
            assert.notEqual(finalBatch.data.finished_at, null);
        });
    },
);

test(
    "a terminal child failure cancels pending siblings and waits for running ones before finalizing",
    { skip: !hasDatabase },
    async () => {
        await withRollback(async (tx) => {
            await tx`DELETE FROM jobs`;
            await tx`DELETE FROM job_batches`;

            const batch = await enqueueTestBatch(tx, {
                key: "test-fail-fast",
                payloads: [{ n: 1 }, { n: 2 }, { n: 3 }],
            });

            await tx`
            UPDATE jobs
               SET max_attempts = 1
             WHERE batch_id = ${batch.id}::bigint
        `;

            const failed = await claimTestJob(tx, "import", "worker-a");
            const running = await claimTestJob(tx, "import", "worker-b");

            await tx.unsafe(
                "SELECT fail_job(_id => $1::bigint, _worker_id => $2::text, _attempts => $3::int, _error => $4::text, _retry_at => now())",
                [failed.id, "worker-a", failed.attempts, "provider exploded"],
            );

            const jobsAfterFailure = await tx`
            SELECT id, state, last_error
              FROM jobs
             WHERE batch_id = ${batch.id}::bigint
             ORDER BY id
        `;

            assert.equal(jobsAfterFailure.length, 3);
            assert.equal(jobsAfterFailure[0].state, "failed");
            assert.equal(jobsAfterFailure[1].state, "running");
            assert.equal(jobsAfterFailure[2].state, "failed");
            assert.equal(jobsAfterFailure[2].last_error, "cancelled because a batch sibling failed");

            const [whileRunning] = await tx.unsafe("SELECT get_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);
            assert.equal(whileRunning.data.state, "running");
            assert.equal(whileRunning.data.finalize_job_id, null);

            await tx.unsafe(
                "SELECT complete_job(_id => $1::bigint, _worker_id => $2::text, _attempts => $3::int, _result => $4::jsonb)",
                [running.id, "worker-b", running.attempts, tx.json({ ok: true })],
            );

            const [finalizing] = await tx.unsafe("SELECT get_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);
            assert.equal(finalizing.data.state, "finalizing");
            assert.equal(finalizing.data.result.succeeded, 1);
            assert.equal(finalizing.data.result.failed, 2);

            const finalizer = await claimTestJob(tx, "mail", "worker-finalizer");
            assert.equal(String(finalizer.id), finalizing.data.finalize_job_id);
            await tx.unsafe(
                "SELECT complete_job(_id => $1::bigint, _worker_id => $2::text, _attempts => $3::int, _result => $4::jsonb)",
                [finalizer.id, "worker-finalizer", finalizer.attempts, tx.json({ handled: true })],
            );

            const [finalBatch] = await tx.unsafe("SELECT get_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);
            assert.equal(finalBatch.data.state, "failed");
            assert.match(finalBatch.data.error, /provider exploded/);
        });
    },
);

test("cancel_job_batch stops pending jobs and suppresses the finalizer", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;
        await tx`DELETE FROM job_batches`;

        const batch = await enqueueTestBatch(tx, {
            key: "test-cancel",
            payloads: [{ n: 1 }, { n: 2 }],
        });

        const running = await claimTestJob(tx, "import", "worker-a");
        const [cancelled] = await tx.unsafe("SELECT cancel_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);

        assert.equal(cancelled.data.ok, true);
        assert.equal(cancelled.data.state, "cancelled");
        assert.equal(cancelled.data.stopped_jobs, 1);

        const [pendingRow] = await tx`
            SELECT state, last_error
              FROM jobs
             WHERE batch_id = ${batch.id}::bigint
               AND id <> ${running.id}::bigint
        `;
        assert.equal(pendingRow.state, "failed");
        assert.equal(pendingRow.last_error, "batch cancelled");

        const [secondCancel] = await tx.unsafe("SELECT cancel_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);
        assert.equal(secondCancel.data.ok, false);
        assert.equal(secondCancel.data.reason, "batch_not_running");

        await tx.unsafe(
            "SELECT complete_job(_id => $1::bigint, _worker_id => $2::text, _attempts => $3::int, _result => $4::jsonb)",
            [running.id, "worker-a", running.attempts, tx.json({ ok: true })],
        );

        const [finalizerCount] = await tx`
            SELECT count(*)::int AS n
              FROM jobs
             WHERE kind = 'test.finalize'
        `;
        assert.equal(finalizerCount.n, 0);

        const [finalBatch] = await tx.unsafe("SELECT get_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);
        assert.equal(finalBatch.data.state, "cancelled");
    });
});

test("an empty batch enqueues its finalizer immediately", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;
        await tx`DELETE FROM job_batches`;

        const batch = await enqueueTestBatch(tx, { key: "test-empty", payloads: [] });

        assert.equal(batch.state, "finalizing");
        assert.match(batch.finalize_job_id, /^\d+$/);

        const finalizer = await claimTestJob(tx, "mail", "worker-finalizer");
        assert.equal(String(finalizer.id), batch.finalize_job_id);
        await tx.unsafe(
            "SELECT complete_job(_id => $1::bigint, _worker_id => $2::text, _attempts => $3::int, _result => $4::jsonb)",
            [finalizer.id, "worker-finalizer", finalizer.attempts, tx.json({})],
        );

        const [finalBatch] = await tx.unsafe("SELECT get_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);
        assert.equal(finalBatch.data.state, "succeeded");
        assert.equal(finalBatch.data.result.jobs, 0);
    });
});

test("requeue_expired_jobs settles a batch when the last child attempt expires", { skip: !hasDatabase }, async () => {
    await withRollback(async (tx) => {
        await tx`DELETE FROM jobs`;
        await tx`DELETE FROM job_batches`;

        const batch = await enqueueTestBatch(tx, { key: "test-expired", payloads: [{ n: 1 }] });
        await tx`UPDATE jobs SET max_attempts = 1 WHERE batch_id = ${batch.id}::bigint`;
        await claimTestJob(tx, "import", "worker-a");

        const rows = await tx.unsafe("SELECT id, state FROM requeue_expired_jobs(_locked_before => $1::timestamptz)", [
            new Date("2999-01-01T00:00:00Z"),
        ]);

        assert.equal(rows.length, 1);
        assert.equal(rows[0].state, "failed");

        const [finalizing] = await tx.unsafe("SELECT get_job_batch(_batch_id => $1::bigint) AS data", [batch.id]);
        assert.equal(finalizing.data.state, "finalizing");
        assert.equal(finalizing.data.result.failed, 1);
    });
});
