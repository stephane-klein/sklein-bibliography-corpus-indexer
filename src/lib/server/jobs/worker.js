import { randomUUID } from "node:crypto";
import { hostname } from "node:os";

import { logger } from "#lib/server/logger.js";
import { onShutdown } from "#lib/server/lifecycle.js";
import { captureRustrakException } from "#lib/server/rustrak.js";
import { NonRetryableJobError } from "./errors.js";
import { JOB_HANDLERS, JOB_RETRY_POLICIES } from "./handlers.js";
import { queueForJobKind, resolveQueueConcurrencies } from "./queues.js";
import { SCHEDULES } from "./schedules.js";
import { nextRetryAt, nextScheduledRun } from "./time.js";
import { sql } from "#lib/server/pg.js";

const DEFAULT_HEARTBEAT_MS = 30_000;
const DEFAULT_LOCK_TIMEOUT_MS = 120_000;
const DEFAULT_POLL_MS = 5_000;
const SCHEDULER_TICK_MS = 30_000;
const RECOVERY_TICK_MS = 60_000;
const SCHEDULER_BATCH_SIZE = 20;
const SHUTDOWN_GRACE_MS = 5_000;

function readSecondsEnv(name, fallbackMs) {
    const raw = process.env[name];

    if (raw === undefined) return fallbackMs;

    const seconds = Number(raw);

    return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : fallbackMs;
}

function createWorkerId() {
    return `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
}

function getState() {
    return (globalThis["job-worker.state"] ??= {
        running: false,
        workerId: null,
        queueConcurrency: null,
        stop: null,
        jobs: new Map(),
    });
}

function withTimeout(promise, ms) {
    let timer;

    return Promise.race([
        promise,
        new Promise((resolve) => {
            timer = setTimeout(resolve, ms);
        }),
    ]).finally(() => clearTimeout(timer));
}

function createWakeSignal() {
    const waiters = new Set();

    return {
        notify() {
            for (const wake of [...waiters]) wake();
        },
        wait(ms, signal) {
            return new Promise((resolve) => {
                let settled = false;
                const finish = () => {
                    if (settled) return;
                    settled = true;
                    waiters.delete(finish);
                    clearTimeout(timer);
                    signal.removeEventListener("abort", finish);
                    resolve();
                };
                const timer = setTimeout(finish, ms);

                waiters.add(finish);
                signal.addEventListener("abort", finish, { once: true });

                if (signal.aborted) finish();
            });
        },
    };
}

export async function startJobWorker(options = {}) {
    const state = getState();

    if (state.running) return state;

    const workerId = options.workerId ?? createWorkerId();
    const queueConcurrency = options.queueConcurrency ?? resolveQueueConcurrencies();
    const activeJobs = new Map();
    const heartbeatMs =
        options.heartbeatMs ??
        readSecondsEnv("SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_HEARTBEAT_SECONDS", DEFAULT_HEARTBEAT_MS);
    const lockTimeoutMs =
        options.lockTimeoutMs ??
        readSecondsEnv("SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_JOB_LOCK_TIMEOUT_SECONDS", DEFAULT_LOCK_TIMEOUT_MS);
    const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
    const abort = new AbortController();
    const wake = createWakeSignal();
    const listen = await sql.listen("jobs_ready", () => wake.notify());

    try {
        await syncSchedules();
        await requeueExpiredJobs(lockTimeoutMs);
        await enqueueInitialPricingRefresh();
    } catch (error) {
        await listen.unlisten();
        throw error;
    }

    const schedulerTimer = setInterval(() => {
        void runSchedulerTick().catch((error) => {
            logger.error({ error }, "Job scheduler tick failed");
            captureRustrakException(error, {
                tags: { service: "worker", component: "scheduler" },
            });
        });
    }, SCHEDULER_TICK_MS);
    const recoveryTimer = setInterval(() => {
        void requeueExpiredJobs(lockTimeoutMs).catch((error) => {
            logger.error({ error }, "Job recovery tick failed");
            captureRustrakException(error, {
                tags: { service: "worker", component: "recovery" },
            });
        });
    }, RECOVERY_TICK_MS);

    let loopsDone = null;

    state.running = true;
    state.workerId = workerId;
    state.queueConcurrency = queueConcurrency;
    state.jobs = activeJobs;
    state.stop = async ({ graceMs = SHUTDOWN_GRACE_MS } = {}) => {
        if (!state.running) return;

        state.running = false;
        abort.abort();
        for (const active of activeJobs.values()) active.abort.abort();
        wake.notify();

        await withTimeout(loopsDone ?? Promise.resolve(), graceMs);

        clearInterval(schedulerTimer);
        clearInterval(recoveryTimer);
        await listen.unlisten();
        state.stop = null;
    };

    onShutdown(() => state.stop?.());

    const loops = Object.entries(queueConcurrency).flatMap(([queue, concurrency]) =>
        Array.from({ length: concurrency }, (_, slot) =>
            runLoop({ workerId, queue, heartbeatMs, pollMs, wake, signal: abort.signal, activeJobs }).catch((error) => {
                logger.error({ error, queue, slot }, "Job worker loop stopped");
                captureRustrakException(error, {
                    tags: { service: "worker", component: "queue_loop", queue, slot: String(slot) },
                });
            }),
        ),
    );

    loopsDone = Promise.all(loops);

    return state;
}

async function syncSchedules() {
    const now = new Date();

    await Promise.all(
        SCHEDULES.map(async (schedule) => {
            const nextRunAt = nextScheduledRun(schedule.cron, now, now, schedule.timezone);

            if (nextRunAt === null) {
                throw new Error(`Schedule ${schedule.name} has no future occurrence`);
            }

            await sql.unsafe(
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
                    schedule.name,
                    schedule.kind,
                    schedule.cron,
                    schedule.timezone,
                    schedule.payload,
                    nextRunAt,
                    queueForJobKind(schedule.kind),
                ],
            );
        }),
    );

    await sql.unsafe("SELECT delete_scheduled_tasks_except(_names => $1::text[])", [
        SCHEDULES.map((schedule) => schedule.name),
    ]);
}

async function requeueExpiredJobs(lockTimeoutMs) {
    const rows = await sql.unsafe(
        `SELECT id, state
         FROM requeue_expired_jobs(
             _locked_before => now() - make_interval(secs => $1::int)
         )`,
        [Math.ceil(lockTimeoutMs / 1000)],
    );

    if (rows.length > 0) {
        logger.warn({ count: rows.length }, "Requeued expired jobs");
    }

    return rows;
}

async function enqueueInitialPricingRefresh() {
    const [row] = await sql.unsafe("SELECT enqueue_initial_pricing_refresh()::text AS id");

    if (row?.id !== null && row?.id !== undefined) {
        logger.info({ jobId: row.id }, "Enqueued initial model price refresh");
    }

    return row?.id ?? null;
}

async function runSchedulerTick() {
    const dueSchedules = await sql`
        SELECT
            name,
            cron,
            timezone,
            next_run_at
        FROM scheduled_tasks
        WHERE next_run_at <= now()
        ORDER BY next_run_at
        LIMIT ${SCHEDULER_BATCH_SIZE}
    `;

    await Promise.all(
        dueSchedules.map(async (schedule) => {
            const nextRunAt = nextScheduledRun(schedule.cron, schedule.next_run_at, new Date(), schedule.timezone);

            if (nextRunAt === null) {
                logger.error({ schedule: schedule.name }, "Schedule has no future occurrence");
                return;
            }

            const [job] = await sql.unsafe(
                `SELECT enqueue_due_scheduled_task(
                    _name => $1::text,
                    _expected_next_run_at => $2::timestamptz,
                    _next_run_at => $3::timestamptz
                ) AS id`,
                [schedule.name, schedule.next_run_at, nextRunAt],
            );

            if (job?.id !== null && job?.id !== undefined) {
                logger.debug({ jobId: job.id, schedule: schedule.name }, "Enqueued scheduled job");
            }
        }),
    );
}

async function runLoop({ workerId, queue, heartbeatMs, pollMs, wake, signal, activeJobs }) {
    while (!signal.aborted) {
        try {
            const [job] = await claimJob(workerId, queue);

            if (!job) {
                await wake.wait(pollMs, signal);
                continue;
            }

            await runJob(job, { workerId, heartbeatMs, activeJobs });
        } catch (error) {
            logger.error({ error, queue }, "Job worker loop failed");
            captureRustrakException(error, {
                tags: { service: "worker", component: "queue_loop", queue },
            });
            await wake.wait(pollMs, signal);
        }
    }
}

async function claimJob(workerId, queue) {
    return sql.unsafe(
        `SELECT *
         FROM claim_job(_worker_id => $1::text, _queue => $2::text)`,
        [workerId, queue],
    );
}

async function runJob(job, { workerId, heartbeatMs, activeJobs }) {
    const controller = new AbortController();
    const active = { abort: controller, jobId: job.id };
    const heartbeat = setInterval(() => {
        void heartbeatJob(job.id, workerId)
            .then((owned) => {
                if (!owned) {
                    logger.warn({ jobId: job.id }, "Job claim lost; aborting the handler");
                    controller.abort();
                }
            })
            .catch((error) => {
                logger.error({ error, jobId: job.id }, "Job heartbeat failed; aborting the handler");
                controller.abort();
            });
    }, heartbeatMs);

    activeJobs.set(job.id, active);

    try {
        const handler = JOB_HANDLERS[job.kind];

        if (!handler) {
            throw new Error(`Unknown job kind: ${job.kind}`);
        }

        const result = await handler(job.payload, {
            job,
            transientPayload: job.transient_payload,
            signal: controller.signal,
            workerId,
        });
        const completed = await completeJob(job.id, workerId, job.attempts, result ?? null);

        if (!completed) {
            logger.warn({ jobId: job.id }, "Job completion rejected; the claim was lost");
        }
    } catch (error) {
        const retryable = !(error instanceof NonRetryableJobError);
        const retryAt = retryable ? nextRetryAt(job.attempts, new Date(), JOB_RETRY_POLICIES[job.kind]) : null;

        captureRustrakException(error, {
            tags: {
                service: "worker",
                component: "job",
                job_kind: job.kind,
                job_id: String(job.id),
                queue: job.queue,
                attempt: String(job.attempts),
                retryable: String(retryable),
                ...(retryAt ? { retry_at: retryAt.toISOString() } : {}),
            },
        });

        const failedState = retryable
            ? await failJob(job.id, workerId, job.attempts, formatError(error), retryAt)
            : await failJobPermanently(job.id, workerId, job.attempts, formatError(error));

        logger.warn(
            { error, failedState, jobId: job.id, retryable },
            retryable ? "Job failed" : "Job failed permanently",
        );
    } finally {
        clearInterval(heartbeat);
        if (activeJobs.get(job.id) === active) activeJobs.delete(job.id);
    }
}

async function heartbeatJob(jobId, workerId) {
    const [row] = await sql.unsafe(
        `SELECT heartbeat_job(
            _id => $1::bigint,
            _worker_id => $2::text
        ) AS owned`,
        [jobId, workerId],
    );

    return row?.owned === true;
}

async function completeJob(jobId, workerId, attempts, result) {
    const [row] = await sql.unsafe(
        `SELECT complete_job(
            _id => $1::bigint,
            _worker_id => $2::text,
            _attempts => $3::int,
            _result => $4::jsonb
        ) AS completed`,
        [jobId, workerId, attempts, result],
    );

    return row?.completed === true;
}

async function failJob(jobId, workerId, attempts, errorMessage, retryAt) {
    const [row] = await sql.unsafe(
        `SELECT fail_job(
            _id => $1::bigint,
            _worker_id => $2::text,
            _attempts => $3::int,
            _error => $4::text,
            _retry_at => $5::timestamptz
        ) AS state`,
        [jobId, workerId, attempts, errorMessage, retryAt],
    );

    return row?.state ?? null;
}

async function failJobPermanently(jobId, workerId, attempts, errorMessage) {
    const [row] = await sql.unsafe(
        `SELECT fail_job_permanently(
            _id => $1::bigint,
            _worker_id => $2::text,
            _attempts => $3::int,
            _error => $4::text
        ) AS state`,
        [jobId, workerId, attempts, errorMessage],
    );

    return row?.state ?? null;
}

function formatError(error) {
    return error instanceof Error ? (error.stack ?? error.message) : String(error);
}
