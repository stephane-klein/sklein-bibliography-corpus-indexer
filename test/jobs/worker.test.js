import assert from "node:assert/strict";
import test from "node:test";

import { nextRetryAt, nextScheduledRun } from "../../src/lib/server/jobs/time.js";

test("nextScheduledRun returns the next minute", () => {
    const now = new Date("2026-11-27T10:00:30Z");
    const next = nextScheduledRun("* * * * *", now, now, "UTC");

    assert.equal(next.toISOString(), "2026-11-27T10:01:00.000Z");
});

test("nextScheduledRun catches up once then skips missed occurrences", () => {
    const next = nextScheduledRun(
        "*/5 * * * *",
        new Date("2026-11-27T10:00:00Z"),
        new Date("2026-11-27T10:17:30Z"),
        "UTC",
    );

    assert.equal(next.toISOString(), "2026-11-27T10:20:00.000Z");
});

test("nextScheduledRun applies the schedule timezone", () => {
    const next = nextScheduledRun(
        "0 3 * * *",
        new Date("2026-11-27T00:00:00Z"),
        new Date("2026-11-27T00:00:00Z"),
        "Europe/Paris",
    );

    assert.equal(next.toISOString(), "2026-11-27T02:00:00.000Z");
});

test("nextScheduledRun rejects an invalid expression", () => {
    assert.throws(() => nextScheduledRun("not a cron", new Date(), new Date(), "UTC"));
});

test("nextRetryAt backs off exponentially and caps at one hour", () => {
    const now = new Date("2026-11-27T10:00:00Z");

    assert.equal(nextRetryAt(1, now).toISOString(), "2026-11-27T10:00:30.000Z");
    assert.equal(nextRetryAt(2, now).toISOString(), "2026-11-27T10:01:00.000Z");
    assert.equal(nextRetryAt(10, now).toISOString(), "2026-11-27T11:00:00.000Z");
});

test("nextRetryAt applies a per-job fixed retry policy", () => {
    const now = new Date("2026-11-27T10:00:00Z");

    assert.equal(nextRetryAt(1, now, { baseSeconds: 60, maxSeconds: 60 }).toISOString(), "2026-11-27T10:01:00.000Z");
    assert.equal(nextRetryAt(3, now, { baseSeconds: 60, maxSeconds: 60 }).toISOString(), "2026-11-27T10:01:00.000Z");
});
