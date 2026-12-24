import assert from "node:assert/strict";
import test from "node:test";

import { limitMarkdownFiles } from "../../src/lib/server/imports/import-limits.js";

const files = [
    { path: "part/00-index.md" },
    { path: "part/chapter-1.md" },
    { path: "part/chapter-2.md" },
    { path: "part/sub/00-index.md" },
    { path: "part/sub/chapter-3.md" },
    { path: "other/00-index.md" },
    { path: "other/chapter-4.md" },
];

function pathsOf(selected) {
    return selected.map((file) => file.path);
}

test("keeps the first content documents and their parent index pages", () => {
    assert.deepEqual(pathsOf(limitMarkdownFiles(files, 2)), [
        "part/00-index.md",
        "part/chapter-1.md",
        "part/chapter-2.md",
    ]);

    assert.deepEqual(pathsOf(limitMarkdownFiles(files, 3)), [
        "part/00-index.md",
        "part/chapter-1.md",
        "part/chapter-2.md",
        "part/sub/00-index.md",
        "part/sub/chapter-3.md",
    ]);
});

test("keeps every file when no limit applies", () => {
    assert.equal(limitMarkdownFiles(files, null), files);
    assert.equal(limitMarkdownFiles(files, 4), files);
    assert.equal(limitMarkdownFiles(files, 10), files);
});
