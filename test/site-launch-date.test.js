import assert from "node:assert/strict";
import test from "node:test";

import { parsePublicLaunchDate } from "../src/lib/server/site-launch-date.js";

test("parsePublicLaunchDate accepts an ISO calendar date", () => {
    assert.equal(parsePublicLaunchDate("2026-12-01"), "2026-12-01");
    assert.equal(parsePublicLaunchDate(" 2024-02-29 "), "2024-02-29");
});

test("parsePublicLaunchDate rejects missing, malformed or impossible dates", () => {
    assert.equal(parsePublicLaunchDate(undefined), null);
    assert.equal(parsePublicLaunchDate(""), null);
    assert.equal(parsePublicLaunchDate("2026-2-1"), null);
    assert.equal(parsePublicLaunchDate("2026-02-30"), null);
    assert.equal(parsePublicLaunchDate("2025-02-29"), null);
    assert.equal(parsePublicLaunchDate("not-a-date"), null);
});
