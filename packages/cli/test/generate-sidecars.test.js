import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as yaml from "js-yaml";

import { MAX_CHUNK_TOKENS, SPLITTER, TOKENIZER } from "../src/chunking.js";
import { runGenerateSidecars } from "../src/generate-sidecars.js";
import { SIDECAR_SCHEMA_VERSION, contentHashOf } from "../src/sidecar.js";

const SOURCE_FILE = "single-document-texts/hello.md";
const BODY = "\n# Hello\n\nWorld.\n";
const CHUNKS = [{ chunk_index: 0, heading_path: "Hello", content_token_count: 2, text: "World." }];

test("refreshes the manifest when only the nanoid changed", async () => {
    await withFixture(async (root) => {
        const fixture = await createDocument(root, {
            nanoid: "a1b2c3d4e5",
            sidecarNanoid: "zzzzzzzzzz",
        });

        await runGenerateSidecars({ path: join(root, "contents", "single-document-texts"), dryRun: false });

        const sidecar = await readSidecar(fixture.sidecarPath);

        assert.equal(sidecar.manifest.nanoid, "a1b2c3d4e5");
        assert.deepEqual(sidecar.chunks, CHUNKS);
        assert.equal(sidecar.manifest.embedding_file, "hello.md.embeddings.bin");
        assert.equal(sidecar.manifest.embedding_provider, "voyage");

        const firstRun = await readFile(fixture.sidecarPath);

        await runGenerateSidecars({ path: join(root, "contents", "single-document-texts"), dryRun: false });

        assert.deepEqual(await readFile(fixture.sidecarPath), firstRun);
    });
});

test("drops the manifest nanoid when the source no longer has one", async () => {
    await withFixture(async (root) => {
        const fixture = await createDocument(root, { nanoid: null, sidecarNanoid: "zzzzzzzzzz" });

        await runGenerateSidecars({ path: join(root, "contents", "single-document-texts"), dryRun: false });

        const sidecar = await readSidecar(fixture.sidecarPath);

        assert.equal("nanoid" in sidecar.manifest, false);
        assert.deepEqual(sidecar.chunks, CHUNKS);
        assert.equal(sidecar.manifest.embedding_file, "hello.md.embeddings.bin");
    });
});

test("refuses a malformed nanoid before writing a sidecar", async () => {
    await withFixture(async (root) => {
        await createDocument(root, { nanoid: "TooShort", sidecarNanoid: "zzzzzzzzzz" });

        await assert.rejects(
            () => runGenerateSidecars({ path: join(root, "contents", "single-document-texts"), dryRun: false }),
            /single-document-texts\/hello\.md: nanoid must be 10 lowercase base36 characters/,
        );
    });
});

async function createDocument(root, { nanoid, sidecarNanoid }) {
    const markdownDir = join(root, "contents", "single-document-texts");
    const markdownPath = join(markdownDir, "hello.md");
    const sidecarPath = `${markdownPath}.yaml`;
    const frontmatter = nanoid === null ? { language: "en" } : { language: "en", nanoid };

    await mkdir(markdownDir, { recursive: true });
    await writeFile(markdownPath, `---\n${yaml.dump(frontmatter)}---\n${BODY}`, "utf8");
    await writeFile(
        sidecarPath,
        yaml.dump(
            {
                manifest: {
                    type: "manifest",
                    schema_version: SIDECAR_SCHEMA_VERSION,
                    source_file: SOURCE_FILE,
                    source_content_hash: contentHashOf("Hello", BODY),
                    ...(sidecarNanoid === null ? {} : { nanoid: sidecarNanoid }),
                    tokenizer: TOKENIZER,
                    max_chunk_tokens: MAX_CHUNK_TOKENS,
                    splitter: SPLITTER,
                    chunk_count: CHUNKS.length,
                    embedding_provider: "voyage",
                    embedding_model: "voyage-4",
                    dimension: 2,
                    embedding_file: "hello.md.embeddings.bin",
                    embedding_format: "float32le",
                    embedding_input_format: "heading_path_text_v1",
                    embedding_input_type: "document",
                    embedding_strategy: "standard",
                },
                chunks: CHUNKS,
            },
            { lineWidth: -1, noRefs: true, sortKeys: false },
        ),
        "utf8",
    );

    return { markdownPath, sidecarPath };
}

async function readSidecar(path) {
    return yaml.load(await readFile(path, "utf8"));
}

async function withFixture(run) {
    const root = await mkdtemp(join(tmpdir(), "generate-sidecars-"));

    try {
        await run(root);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
}
