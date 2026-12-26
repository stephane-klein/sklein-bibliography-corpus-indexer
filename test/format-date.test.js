import assert from "node:assert/strict";
import test from "node:test";

import { formatDate, formatDateTime } from "../src/lib/shared/format-date.js";

test("formats dates and datetimes in French and English", () => {
    assert.equal(formatDate("2026-12-09T12:00:00Z", "fr"), "9 déc. 2026");
    assert.equal(formatDate("2026-12-09T12:00:00Z", "en"), "Dec 9, 2026");
    assert.equal(formatDateTime("2026-12-26T10:20:15Z", "fr"), "26 déc. 2026, 11:20");
    assert.equal(formatDateTime("2026-12-26T10:20:15Z", "en"), "Dec 26, 2026, 11:20 AM");
});

test("returns an em dash for an invalid datetime", () => {
    assert.equal(formatDateTime(null, "fr"), "—");
    assert.equal(formatDateTime("invalid", "en"), "—");
});
