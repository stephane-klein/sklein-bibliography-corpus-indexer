import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as yaml from "js-yaml";

import { runAssignNanoids, withConfigNanoid, withFrontmatterNanoid } from "../src/assign-nanoids.js";
import { parseMarkdown } from "../src/markdown.js";
import { normalizeNanoid } from "../src/nanoid.js";

const API_URL = "https://example.test";
const TOKEN = "secret-token";

test("withFrontmatterNanoid inserts the key after the opening marker", () => {
    assert.equal(
        withFrontmatterNanoid("---\ntitle: A\n---\n\nBody.\n", "a1b2c3d4e5"),
        '---\nnanoid: "a1b2c3d4e5"\ntitle: A\n---\n\nBody.\n',
    );
    assert.equal(
        withFrontmatterNanoid("---\r\ntitle: A\r\n---\r\nBody.\r\n", "a1b2c3d4e5"),
        '---\r\nnanoid: "a1b2c3d4e5"\r\ntitle: A\r\n---\r\nBody.\r\n',
    );
    assert.equal(
        withFrontmatterNanoid("# No frontmatter\n", "a1b2c3d4e5"),
        '---\nnanoid: "a1b2c3d4e5"\n---\n# No frontmatter\n',
    );
});

test("withConfigNanoid puts the key first", () => {
    assert.equal(
        withConfigNanoid("title: Book\nslug: book\n", "a1b2c3d4e5"),
        'nanoid: "a1b2c3d4e5"\ntitle: Book\nslug: book\n',
    );
});

test("assigns the database nanoids and generates the missing ones", async (t) => {
    await withFixture(async (root) => {
        await createCorpus(root);
        const fetch = stubNanoidEndpoint(t, [
            {
                data: [
                    {
                        id: 1,
                        nanoid: "aaaaaaaaaa",
                        slug: "single/a",
                        depth: 0,
                        markdown_source_file: "single-document-texts/a.md",
                    },
                ],
                next_cursor: 1,
            },
            {
                data: [{ id: 2, nanoid: "bbbbbbbbbb", slug: "test-book", depth: 0, markdown_source_file: null }],
                next_cursor: null,
            },
        ]);

        await runAssignNanoids({ path: join(root, "contents"), url: API_URL, token: TOKEN, dryRun: false });

        assert.equal(fetch.calls.length, 2);
        assert.match(fetch.calls[0], /page_size=1000$/);
        assert.match(fetch.calls[1], /page_size=1000&cursor=1$/);
        assert.equal((await readNanoid(join(root, "contents", "single-document-texts", "a.md"))).nanoid, "aaaaaaaaaa");
        assert.equal(
            yaml.load(await readFile(join(root, "contents", "books", "test-book", "config.yaml"), "utf8")).nanoid,
            "bbbbbbbbbb",
        );

        const generatedB = (await readNanoid(join(root, "contents", "single-document-texts", "b.md"))).nanoid;
        const generatedChapter = (
            await readNanoid(join(root, "contents", "books", "test-book", "markdown", "01-preface.md"))
        ).nanoid;

        assert.equal(normalizeNanoid(generatedB), generatedB);
        assert.equal(normalizeNanoid(generatedChapter), generatedChapter);
        assert.notEqual(generatedB, generatedChapter);
        assert.notEqual(generatedB, "aaaaaaaaaa");
        assert.notEqual(generatedChapter, "bbbbbbbbbb");
    });
});

test("a second run changes nothing", async (t) => {
    await withFixture(async (root) => {
        await createCorpus(root);
        stubNanoidEndpoint(t, [{ data: [], next_cursor: null }]);
        const files = await snapshot(root);

        await runAssignNanoids({ path: join(root, "contents"), url: API_URL, token: TOKEN, dryRun: false });
        const afterFirst = await snapshot(root);

        await runAssignNanoids({ path: join(root, "contents"), url: API_URL, token: TOKEN, dryRun: false });

        assert.notDeepEqual(afterFirst, files);
        assert.deepEqual(await snapshot(root), afterFirst);
    });
});

test("a dry run writes nothing", async (t) => {
    await withFixture(async (root) => {
        await createCorpus(root);
        stubNanoidEndpoint(t, [{ data: [], next_cursor: null }]);
        const before = await snapshot(root);

        await runAssignNanoids({ path: join(root, "contents"), url: API_URL, token: TOKEN, dryRun: true });

        assert.deepEqual(await snapshot(root), before);
    });
});

test("keeps the source nanoid when the database gives another value", async (t) => {
    await withFixture(async (root) => {
        const markdownPath = join(root, "contents", "single-document-texts", "a.md");
        await mkdir(join(root, "contents", "single-document-texts"), { recursive: true });
        await writeFile(markdownPath, '---\nnanoid: "cccccccccc"\ntitle: A\n---\n\nBody.\n', "utf8");
        stubNanoidEndpoint(t, [
            {
                data: [
                    {
                        id: 1,
                        nanoid: "aaaaaaaaaa",
                        slug: "single/a",
                        depth: 0,
                        markdown_source_file: "single-document-texts/a.md",
                    },
                ],
                next_cursor: null,
            },
        ]);

        await runAssignNanoids({
            path: join(root, "contents", "single-document-texts"),
            url: API_URL,
            token: TOKEN,
            dryRun: false,
        });

        assert.equal((await readNanoid(markdownPath)).nanoid, "cccccccccc");
    });
});

test("refuses two sources that end up with the same nanoid", async (t) => {
    await withFixture(async (root) => {
        await mkdir(join(root, "contents", "single-document-texts"), { recursive: true });
        await writeFile(
            join(root, "contents", "single-document-texts", "a.md"),
            '---\nnanoid: "aaaaaaaaaa"\n---\n',
            "utf8",
        );
        await writeFile(
            join(root, "contents", "single-document-texts", "b.md"),
            '---\nnanoid: "aaaaaaaaaa"\n---\n',
            "utf8",
        );
        stubNanoidEndpoint(t, [{ data: [], next_cursor: null }]);

        await assert.rejects(
            () =>
                runAssignNanoids({
                    path: join(root, "contents", "single-document-texts"),
                    url: API_URL,
                    token: TOKEN,
                    dryRun: true,
                }),
            /duplicate nanoid aaaaaaaaaa in single-document-texts\/a\.md and single-document-texts\/b\.md/,
        );
    });
});

function stubNanoidEndpoint(t, pages) {
    const calls = [];
    const originalFetch = globalThis.fetch;

    t.after(() => {
        globalThis.fetch = originalFetch;
    });

    globalThis.fetch = async (url) => {
        calls.push(String(url));
        const cursor = new URL(url).searchParams.get("cursor");
        const page = cursor === null ? pages[0] : pages[1];

        return Response.json(page);
    };

    return { calls };
}

async function createCorpus(root) {
    await mkdir(join(root, "contents", "single-document-texts"), { recursive: true });
    const bookDir = join(root, "contents", "books", "test-book");
    await mkdir(join(bookDir, "markdown"), { recursive: true });

    await writeFile(join(root, "contents", "single-document-texts", "a.md"), "---\ntitle: A\n---\n\nBody A.\n", "utf8");
    await writeFile(join(root, "contents", "single-document-texts", "b.md"), "---\ntitle: B\n---\n\nBody B.\n", "utf8");
    await writeFile(join(bookDir, "config.yaml"), "title: Test Book\nslug: test-book\n", "utf8");
    await writeFile(
        join(bookDir, "markdown", "01-preface.md"),
        "---\nepub_to_markdown_schema: 1\ntitle: Preface\npath: 01-preface\n---\n\nHello.\n",
        "utf8",
    );
}

async function readNanoid(path) {
    return parseMarkdown(await readFile(path, "utf8")).frontmatter;
}

async function snapshot(root) {
    return await Promise.all(
        [
            join(root, "contents", "single-document-texts", "a.md"),
            join(root, "contents", "single-document-texts", "b.md"),
            join(root, "contents", "books", "test-book", "config.yaml"),
            join(root, "contents", "books", "test-book", "markdown", "01-preface.md"),
        ].map(async (path) => [path, await readFile(path, "utf8")]),
    );
}

async function withFixture(run) {
    const root = await mkdtemp(join(tmpdir(), "assign-nanoids-"));

    try {
        await run(root);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
}
