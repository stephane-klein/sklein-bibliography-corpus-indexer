import assert from "node:assert/strict";
import test from "node:test";

import { elapsedSeconds, formatElapsedDuration } from "../src/lib/shared/format-duration.js";

test("formats elapsed durations from seconds to hours", () => {
    assert.equal(formatElapsedDuration(0), "0 s");
    assert.equal(formatElapsedDuration(12), "12 s");
    assert.equal(formatElapsedDuration(59.6), "1 min");
    assert.equal(formatElapsedDuration(60), "1 min");
    assert.equal(formatElapsedDuration(67), "1 min 07 s");
    assert.equal(formatElapsedDuration(228), "3 min 48 s");
    assert.equal(formatElapsedDuration(3600), "1 h");
    assert.equal(formatElapsedDuration(3660), "1 h 1 min");
    assert.equal(formatElapsedDuration(null), "0 s");
});

test("computes elapsed seconds between two timestamps", () => {
    assert.equal(elapsedSeconds("2026-12-23T01:14:00Z", "2026-12-23T01:15:48Z"), 108);
    assert.equal(elapsedSeconds("2026-12-23T01:15:48Z", "2026-12-23T01:14:00Z"), 0);
    assert.equal(elapsedSeconds(null, "2026-12-23T01:14:00Z"), null);
    assert.equal(elapsedSeconds("invalid", "2026-12-23T01:14:00Z"), null);
});
