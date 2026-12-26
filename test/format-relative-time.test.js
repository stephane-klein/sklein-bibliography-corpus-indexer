import assert from "node:assert/strict";
import test from "node:test";

import { formatRelativeTime } from "../src/lib/shared/format-relative-time.js";

const now = Date.parse("2026-12-26T12:00:00Z");

function secondsBeforeNow(seconds) {
    return new Date(now - seconds * 1000).toISOString();
}

test("formats relative activity times in French and English", () => {
    assert.equal(formatRelativeTime(secondsBeforeNow(30), "fr", now, { justNow: "à l’instant" }), "à l’instant");
    assert.equal(formatRelativeTime(secondsBeforeNow(30), "en", now, { justNow: "just now" }), "just now");
    assert.equal(formatRelativeTime(secondsBeforeNow(60), "fr", now), "il y a 1 minute");
    assert.equal(formatRelativeTime(secondsBeforeNow(60), "en", now), "1 minute ago");
    assert.equal(formatRelativeTime(secondsBeforeNow(5 * 60), "fr", now), "il y a 5 minutes");
    assert.equal(formatRelativeTime(secondsBeforeNow(5 * 60), "en", now), "5 minutes ago");
    assert.equal(formatRelativeTime(secondsBeforeNow(2 * 60 * 60), "fr", now), "il y a 2 heures");
    assert.equal(formatRelativeTime(secondsBeforeNow(2 * 60 * 60), "en", now), "2 hours ago");
    assert.equal(formatRelativeTime(secondsBeforeNow(24 * 60 * 60), "fr", now), "il y a 1 jour");
    assert.equal(formatRelativeTime(secondsBeforeNow(24 * 60 * 60), "en", now), "1 day ago");
    assert.equal(formatRelativeTime(secondsBeforeNow(3 * 24 * 60 * 60), "fr", now), "il y a 3 jours");
    assert.equal(formatRelativeTime(secondsBeforeNow(3 * 24 * 60 * 60), "en", now), "3 days ago");
    assert.equal(formatRelativeTime(secondsBeforeNow(60 * 24 * 60 * 60), "fr", now), "il y a 2 mois");
    assert.equal(formatRelativeTime(secondsBeforeNow(60 * 24 * 60 * 60), "en", now), "2 months ago");
    assert.equal(formatRelativeTime(secondsBeforeNow(400 * 24 * 60 * 60), "fr", now), "il y a 1 an");
    assert.equal(formatRelativeTime(secondsBeforeNow(400 * 24 * 60 * 60), "en", now), "1 year ago");
});

test("returns an em dash for invalid activity timestamps", () => {
    assert.equal(formatRelativeTime(null, "fr", now), "—");
    assert.equal(formatRelativeTime("invalid", "en", now), "—");
});
