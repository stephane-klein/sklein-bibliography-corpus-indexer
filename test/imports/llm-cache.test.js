import assert from "node:assert/strict";
import test from "node:test";

import { buildImportLlmCachePrefix, createImportLlmCache } from "../../src/lib/server/imports/llm-cache.js";

const SOURCE_SHA = `sha256:${"a".repeat(64)}`;

test("stores LLM responses under the source cache prefix", async () => {
    const objects = new Map();
    const cache = createImportLlmCache({
        sourceSha256: SOURCE_SHA,
        exists: async (path) => objects.has(path),
        readText: async (path) => objects.get(path),
        writeText: async (path, text) => {
            objects.set(path, text);
        },
    });

    assert.equal(cache.prefix, `cache/${"a".repeat(64)}/llm/`);
    assert.equal(await cache.get("roles/0001"), undefined);

    await cache.set("roles/0001", { roles: { c1: "quote" } });

    assert.deepEqual([...objects.keys()], [`cache/${"a".repeat(64)}/llm/roles/0001.json`]);
    assert.deepEqual(await cache.get("roles/0001"), { roles: { c1: "quote" } });
});

test("rejects an invalid source hash", () => {
    assert.throws(() => buildImportLlmCachePrefix("bad"), /sha256:<hex>/);
});
