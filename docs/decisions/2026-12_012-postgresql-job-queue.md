---
status: accepted
date: 2026-12-16
decision-makers: Stéphane Klein
ai-assistants: DeepSeek V4.1 Flash (OpenCode Go)
---

# ADR 012 — PostgreSQL-backed job queue and cron scheduler

## Context and Problem Statement

The application had no way to run an action outside an HTTP request. It had no
queue, no worker, and no scheduled task. A slow action, such as sending an email,
running an import, or cleaning data, either blocked the HTTP response or stayed a
command run by hand.

Two needs must be covered:

- one-shot jobs, triggered by a route or a script;
- recurring actions, described by a cron expression.

The queue must live in PostgreSQL. The project already uses PostgreSQL directly,
without an ORM, and the deployment does not operate Redis or another queue
service.

The worker must run in two ways with the same code:

- in a separate process or container, started by `entrypoint.sh worker`;
- in the web process, only when `SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_WORKER_MODE`
  is set to `in-process`.

The web process starts without a worker by default. The Helm chart sets the
in-process mode for now through `worker.mode`, so the deployed pod runs the
worker alongside the web application.

The cron must stay correct when several workers run. When a worker is killed in
the middle of a job, the behavior must be documented: retry, loss, or replay. The
handlers must know what this implies.

This feature was backported from `sveltekit-ssr-skeleton` commit
`4267266ce8e93325d9fa525b898a9e2e12bce07c` and adapted to this project. The demo
page, its remote function and the demo schedule are not kept. The environment
variables use the project prefix, and the migration is numbered `00046`.

## Decision Drivers

- No new external service: the queue and the worker use PostgreSQL. The worker
  is an application process, not a third-party service to operate.
- One database library: the existing `postgres` pool, with `pg-metrics`,
  `waitForDb`, and `sql.end`.
- One migration system and one consolidated schema: `postgres-shift`,
  `sqls/migrations/`, and `sqls/schema.sql`.
- The worker runs in a separate container or in the web process with the same
  code. The web process starts without a worker by default.
- Easy integration into the project, without a large refactoring.

## Considered Options

- **A. [pg-boss](https://github.com/timgit/pg-boss) 12.40.0** — a complete
  PostgreSQL queue library.
- **B. [graphile-worker](https://github.com/graphile/worker) 0.18.0** — a
  PostgreSQL queue library with a SQL-first job API.
- **C. A `jobs` table and a `scheduled_tasks` table, with
  [croner](https://github.com/Hexagon/croner) 11.0.1** — the queue is written in
  the project's SQL.

The facts were collected on 2026-11-27 from npm and the GitHub API.

| Option                                                     | Version       | License              | Economic model                                                     | Queue storage                                              | Locking                                                          | Cron                          | Maintenance                                    |
| :--------------------------------------------------------- | :------------ | :------------------- | :----------------------------------------------------------------- | :--------------------------------------------------------- | :--------------------------------------------------------------- | :---------------------------- | :--------------------------------------------- |
| A. [pg-boss](https://github.com/timgit/pg-boss)            | 12.40.0       | MIT                  | Community: one maintainer, sponsors, no paid edition               | `pgboss` schema, owned by the library                      | `FOR UPDATE SKIP LOCKED`                                         | cron and RRULE                | 4,167 stars, 11 open issues, pushed 2026-11-27 |
| B. [graphile-worker](https://github.com/graphile/worker)   | 18.0.0        | MIT core             | Open Core: Worker Pro is proprietary, from 25 to 100 USD per month | `graphile_worker` schema, private tables and a `jobs` view | `FOR UPDATE SKIP LOCKED`                                         | crontab with `known_crontabs` | 2,455 stars, 47 open issues, pushed 2026-11-25 |
| C. Home-made + [croner](https://github.com/Hexagon/croner) | croner 11.0.1 | Project code and MIT | —                                                                  | `jobs` and `scheduled_tasks`                               | `FOR UPDATE SKIP LOCKED` and a compare-and-swap on `next_run_at` | croner computes `next_run_at` | The project owns the code                      |

Scheduler libraries without persistence were also evaluated. They can only
evaluate or trigger cron expressions. croner is the closest match to a minimal
scheduler: zero dependencies, MIT license, `nextRun()` and `nextRuns()`,
timezone support, 5/6/7 field expressions, and overrun protection. It computes
the next occurrence; it does not carry the queue.

## Decision Outcome

Chosen option: **C. A `jobs` table and a `scheduled_tasks` table, with croner for
cron evaluation.**

### Store the queue in PostgreSQL

The queue is a pair of tables in the application schema. The server code inserts
a job in PostgreSQL, and a worker claims it to run its handler. The database is
the only interface.

### Write the queue in the project's SQL

The queue is SQL the project owns: the schema, states, and functions stay in
`sqls/schema.sql` and `sqls/functions.sql`. The migration is
`sqls/migrations/00046_jobs.sql`.

### Compute the cron with croner

croner stores nothing: it is an occurrence calculator, not a queue. The
`scheduled_tasks` row remains the durable state, and croner computes `next_run_at`
from the cron expression, the timezone, and the previous occurrence. A schedule
that was due while no worker was running is caught up once.

### Run the worker in a separate process or in the web process

The worker runs in a separate process by default. The web process starts a
worker only with
`SKLEIN_BIBLIOGRAPHY_CORPUS_INDEXER_WORKER_MODE=in-process`, and the same worker
code serves both cases. The Helm chart sets this variable from `worker.mode`,
default `in-process`, for now.

### Replay an interrupted job

When a worker is killed in the middle of a job, the job stays `running` in
PostgreSQL. After the lock timeout, the next worker moves it back to pending and
replays it. A job can therefore run more than once after a crash, and handlers
must be idempotent.

### Implementation estimate

| Item                  | Estimate                      |
| :-------------------- | :---------------------------- |
| SQL tables            | 2 (`jobs`, `scheduled_tasks`) |
| SQL functions         | 10, including the trigger     |
| SQL code lines        | about 340                     |
| JavaScript code lines | about 450                     |

### Strengths and weaknesses of the chosen option

**No new external service**

- Good, because the queue and the worker use PostgreSQL. No Redis or another
  service is added to operate.

**One database library**

- Good, because the existing `postgres` pool is used, with its `pg-metrics`,
  `waitForDb`, and `sql.end` integration. There is no second pool and no custom
  adapter.

**One migration system and one consolidated schema**

- Good, because `postgres-shift`, `sqls/migrations/`, and `sqls/schema.sql` also
  manage the queue. No second migration system is needed.

**The worker in a separate process or in the web process**

- Good, because the same worker code runs in both modes, and the web process
  starts without a worker by default.

**Reimplementing a queue**

- Bad, because the problem has been solved for a long time by mature libraries,
  and a home-made implementation adds code to maintain.
- Good, because the queue matches the project's exact needs and doctrine, without
  a feature the project does not need.
- Good, because the project does not depend on a library's breaking changes.

## Pros and Cons of the Other Options

### A. pg-boss

**Strengths**

- Retries, cron and RRULE scheduling, heartbeats, singleton keys, dead letters,
  and multi-instance supervision are provided.
- The library is MIT licensed and actively maintained.
- It has no paid edition.
- Jobs can be inserted from SQL: `pgboss.create_queue('name', '{}'::jsonb)` then
  `INSERT INTO pgboss.job (name, data)`. This also works from a trigger.

**Weaknesses**

- The `pgboss` schema and its migrations belong to the library (schema version
  48). They cannot be put in `sqls/schema.sql`, and `postgres-shift` does not
  manage them.
- The library requires `pg`. Using the existing `postgres` pool requires a custom
  `db` adapter that returns every result set of a multi-statement query.
- A raw SQL insert does not emit the LISTEN/NOTIFY notification that `send()`
  emits, so the worker picks the job up at the next poll.

### B. graphile-worker

**Strengths**

- The library provides a SQL-first job API: `graphile_worker.add_job()` and a
  `jobs` view.
- It provides cron, job keys, retries with exponential backoff, and a `jobs` view
  for status.
- The core is MIT licensed and actively maintained.

**Weaknesses**

- When a worker is killed, its jobs stay locked for four hours by default. The
  configurable recovery is Worker Pro, a proprietary preset from 25 to 100 USD
  per month. The open-core model eliminates the option.
- The schema and migrations belong to the library.
- The library requires `pg`.

## More Information

- [`docs/agents/jobs.md`](../agents/jobs.md)
- [`sqls/migrations/00046_jobs.sql`](../../sqls/migrations/00046_jobs.sql)
- [pg-boss](https://github.com/timgit/pg-boss) — version 12.40.0, MIT.
- [pg-boss SQL job table](https://pgboss.io/sql/job-table) — direct SQL inserts.
- [graphile-worker](https://github.com/graphile/worker) — version 0.18.0, MIT
  core.
- [Graphile Worker Pro](https://worker.graphile.org/docs/pro) — proprietary
  preset.
- [croner](https://github.com/Hexagon/croner) — version 11.0.1, MIT.
- Backport source: `sveltekit-ssr-skeleton` commit
  `4267266ce8e93325d9fa525b898a9e2e12bce07c`.
