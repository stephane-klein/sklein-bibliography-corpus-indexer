import assert from "node:assert/strict";
import test from "node:test";

import { formatTimecode, leadingTimecode, parseTimecode, youtubeUrlAt } from "../src/lib/shared/video-timecode.js";

test("parses a mm:ss or h:mm:ss label into seconds", () => {
    assert.equal(parseTimecode("0:03"), 3);
    assert.equal(parseTimecode("11:27"), 687);
    assert.equal(parseTimecode("1:02:03"), 3723);
    assert.equal(parseTimecode("99:03"), null);
    assert.equal(parseTimecode("bad"), null);
});

test("reads a leading timecode marker", () => {
    assert.deepEqual(leadingTimecode("[0:03] Bonjour."), { seconds: 3, label: "0:03", length: 7 });
    assert.deepEqual(leadingTimecode("[1:02:03] Autre."), { seconds: 3723, label: "1:02:03", length: 10 });
    assert.equal(leadingTimecode("Bonjour."), null);
});

test("formats seconds for a badge", () => {
    assert.equal(formatTimecode(3), "0:03");
    assert.equal(formatTimecode(687), "11:27");
    assert.equal(formatTimecode(3723), "1:02:03");
    assert.equal(formatTimecode(-1), null);
});

test("builds a YouTube deep link", () => {
    assert.equal(
        youtubeUrlAt("https://www.youtube.com/watch?v=nurQ-jxwM7s", 3),
        "https://www.youtube.com/watch?v=nurQ-jxwM7s&t=3s",
    );
    assert.equal(youtubeUrlAt("https://youtu.be/nurQ-jxwM7s", 3), "https://youtu.be/nurQ-jxwM7s?t=3s");
    assert.equal(youtubeUrlAt("https://example.test/video", 3), null);
    assert.equal(youtubeUrlAt("https://www.youtube.com/watch?v=nurQ-jxwM7s", -1), null);
});
