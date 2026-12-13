import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { buildTimecodeUpgrade, runUpgradeTimecodes } from "../src/upgrade-timecodes.js";

const SOURCE_FILE = "single-document-texts/david-cayla/2019-06-19_video.fr.md";
const SOURCE = `---
has_timecodes: true
---

# Titre

[0:03] Bonjour.

[0:10] Suite.
`;

test("builds the upgrade payload from the leading markers", () => {
    const payload = buildTimecodeUpgrade({
        sourceFile: SOURCE_FILE,
        body: "[0:03] Bonjour.\n\n[0:10] Suite.\n",
        frontmatter: { has_timecodes: true },
        title: "Titre",
    });

    assert.deepEqual(payload, {
        source_file: SOURCE_FILE,
        chunks: [
            { chunk_index: 0, start_seconds: 3, text: "[0:03] Bonjour." },
            { chunk_index: 1, start_seconds: 10, text: "[0:10] Suite." },
        ],
    });
});

test("refuses a document without has_timecodes", () => {
    assert.throws(
        () =>
            buildTimecodeUpgrade({
                sourceFile: SOURCE_FILE,
                body: "[0:03] Bonjour.\n",
                frontmatter: {},
                title: "Titre",
            }),
        /does not set has_timecodes: true/,
    );
});

test("refuses a document without a timecode", () => {
    assert.throws(
        () =>
            buildTimecodeUpgrade({
                sourceFile: SOURCE_FILE,
                body: "Bonjour.\n",
                frontmatter: { has_timecodes: true },
                title: "Titre",
            }),
        /no leading timecode was found/,
    );
});

test("sends only the timecodes to the admin endpoint", async (t) => {
    const root = await mkdtemp(join(tmpdir(), "upgrade-timecodes-"));
    const contentsDir = join(root, "contents");
    const file = join(contentsDir, SOURCE_FILE);
    const calls = [];
    const originalFetch = globalThis.fetch;

    t.after(async () => {
        globalThis.fetch = originalFetch;
        await rm(root, { recursive: true, force: true });
    });

    await mkdir(join(contentsDir, "single-document-texts", "david-cayla"), { recursive: true });
    await writeFile(file, SOURCE, "utf8");

    globalThis.fetch = async (url, options) => {
        calls.push({ url, options });
        return Response.json({
            data: { source_file: SOURCE_FILE, requested: 2, updated: 2, unchanged: 0 },
        });
    };

    await runUpgradeTimecodes({
        path: file,
        contentsDir,
        url: "https://example.test",
        token: "secret-token",
        dryRun: false,
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://example.test/api/v1/admin/hierarchical-content-chunks/start-seconds");
    assert.equal(calls[0].options.method, "PUT");
    assert.deepEqual(JSON.parse(calls[0].options.body), {
        source_file: SOURCE_FILE,
        chunks: [
            { chunk_index: 0, start_seconds: 3, text: "[0:03] Bonjour." },
            { chunk_index: 1, start_seconds: 10, text: "[0:10] Suite." },
        ],
    });
});
