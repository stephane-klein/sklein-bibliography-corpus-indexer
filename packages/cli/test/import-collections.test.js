import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { bodyContractWarnings, extractDocumentNanoids, loadCollections } from "../src/import-collections.js";

async function withFixture(run) {
    const root = await mkdtemp(join(tmpdir(), "import-collections-"));

    try {
        await run(root);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
}

async function writeCollection(root, name, config, body) {
    const directory = join(root, "collections", name);

    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "config.yaml"), config, "utf8");
    await writeFile(join(directory, "body.html"), body, "utf8");

    return directory;
}

test("loads a collection with the folder name as the default slug", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie et mathématiques\nowner_email: owner@example.com\nitems:\n  - books/democratie\n  - single-document-texts/nash\n",
            '<p>Body</p><a href="/documents/aaaaaaaaaa/">Nash</a>',
        );

        const [collection] = await loadCollections(join(root, "collections"));

        assert.equal(collection.slug, "democratie");
        assert.equal(collection.title, "Démocratie et mathématiques");
        assert.equal(collection.ownerEmail, "owner@example.com");
        assert.equal(collection.nanoid, null);
        assert.equal(collection.draft, true);
        assert.equal(collection.visibility, "private");
        assert.deepEqual(collection.sharedWith, []);
        assert.deepEqual(collection.items, ["books/democratie", "single-document-texts/nash"]);
        assert.match(collection.bodyHtml, /Nash/);
    });
});

test("uses the explicit slug and nanoid", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "dossier",
            'title: Démocratie\nslug: democratie\nnanoid: "a1b2c3d4e5"\nowner_email: owner@example.com\n',
            "<p>Body</p>",
        );

        const [collection] = await loadCollections(join(root, "collections", "dossier"));

        assert.equal(collection.slug, "democratie");
        assert.equal(collection.nanoid, "a1b2c3d4e5");
        assert.deepEqual(collection.items, []);
    });
});

test("reads draft false from config.yaml", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\ndraft: false\n",
            "<p>Body</p>",
        );

        const [collection] = await loadCollections(join(root, "collections"));

        assert.equal(collection.draft, false);
    });
});

test("rejects a draft that is not a boolean", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            'title: Démocratie\nowner_email: owner@example.com\ndraft: "yes"\n',
            "<p>Body</p>",
        );

        await assert.rejects(() => loadCollections(join(root, "collections")), /draft must be a boolean/);
    });
});

test("reads the visibility and shared emails from config.yaml", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\ndraft: false\nvisibility: shared\nshared_with:\n  - bob@example.com\n  - Carol@Example.com\n",
            "<p>Body</p>",
        );

        const [collection] = await loadCollections(join(root, "collections"));

        assert.equal(collection.draft, false);
        assert.equal(collection.visibility, "shared");
        assert.deepEqual(collection.sharedWith, ["bob@example.com", "Carol@Example.com"]);
    });
});

test("rejects an unknown visibility", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\nvisibility: friends\n",
            "<p>Body</p>",
        );

        await assert.rejects(
            () => loadCollections(join(root, "collections")),
            /visibility must be private, shared or public/,
        );
    });
});

test("rejects malformed shared emails", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\nshared_with:\n  - not-an-email\n",
            "<p>Body</p>",
        );

        await assert.rejects(
            () => loadCollections(join(root, "collections")),
            /shared_with must be a list of email addresses/,
        );
    });
});

test("rejects duplicate shared emails", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\nshared_with:\n  - bob@example.com\n  - Bob@example.com\n",
            "<p>Body</p>",
        );

        await assert.rejects(
            () => loadCollections(join(root, "collections")),
            /shared_with must not contain duplicates/,
        );
    });
});

test("rejects a collection without a title", async () => {
    await withFixture(async (root) => {
        await writeCollection(root, "democratie", "owner_email: owner@example.com\n", "<p>Body</p>");

        await assert.rejects(() => loadCollections(join(root, "collections")), /title is required/);
    });
});

test("rejects a collection without body.html", async () => {
    await withFixture(async (root) => {
        const directory = join(root, "collections", "democratie");

        await mkdir(directory, { recursive: true });
        await writeFile(join(directory, "config.yaml"), "title: Démocratie\nowner_email: owner@example.com\n", "utf8");

        await assert.rejects(() => loadCollections(join(root, "collections")), /body\.html is required/);
    });
});

test("rejects a body over the limit", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\n",
            "a".repeat(262145),
        );

        await assert.rejects(() => loadCollections(join(root, "collections")), /must not exceed 262144 bytes/);
    });
});

test("rejects duplicate items", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\nitems:\n  - books/a\n  - books/a\n",
            "<p>Body</p>",
        );

        await assert.rejects(() => loadCollections(join(root, "collections")), /items must not contain duplicates/);
    });
});

test("rejects a malformed slug", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nslug: Democracie\nowner_email: owner@example.com\n",
            "<p>Body</p>",
        );

        await assert.rejects(() => loadCollections(join(root, "collections")), /slug must be lowercase/);
    });
});

test("accepts a body whose classes are not in the library", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\n",
            '<style>@scope (.page-body) { .prose { color: red } }</style><p class="prose">Body</p>',
        );

        const [collection] = await loadCollections(join(root, "collections"));

        assert.equal(collection.slug, "democratie");
    });
});

test("rejects a style block that is not wrapped in @scope", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\n",
            "<style>p { color: red }</style><p>Body</p>",
        );

        await assert.rejects(() => loadCollections(join(root, "collections")), /not wrapped in @scope \(\.page-body\)/);
    });
});

test("accepts a style block wrapped in @scope", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\n",
            "<style>@scope (.page-body) { p { color: red } }</style><p>Body</p>",
        );

        const [collection] = await loadCollections(join(root, "collections"));

        assert.equal(collection.slug, "democratie");
    });
});

test("accepts a body that uses the contract", async () => {
    await withFixture(async (root) => {
        await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\n",
            '<section class="mt-8"><article class="border p-3 mt-2 text-teal-700">x</article></section>',
        );

        const [collection] = await loadCollections(join(root, "collections"));

        assert.equal(collection.slug, "democratie");
    });
});

test("reads an optional script.js", async () => {
    await withFixture(async (root) => {
        const directory = await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\n",
            "<p>Body</p>",
        );
        await writeFile(join(directory, "script.js"), 'document.title = "x";', "utf8");

        const [collection] = await loadCollections(join(root, "collections"));

        assert.equal(collection.bodyJs, 'document.title = "x";');
    });
});

test("defaults script.js to an empty string", async () => {
    await withFixture(async (root) => {
        await writeCollection(root, "democratie", "title: Démocratie\nowner_email: owner@example.com\n", "<p>Body</p>");

        const [collection] = await loadCollections(join(root, "collections"));

        assert.equal(collection.bodyJs, "");
    });
});

test("rejects a script over the limit", async () => {
    await withFixture(async (root) => {
        const directory = await writeCollection(
            root,
            "democratie",
            "title: Démocratie\nowner_email: owner@example.com\n",
            "<p>Body</p>",
        );
        await writeFile(join(directory, "script.js"), "a".repeat(65537), "utf8");

        await assert.rejects(
            () => loadCollections(join(root, "collections")),
            /script\.js must not exceed 65536 bytes/,
        );
    });
});

test("extracts document nanoids from body links", () => {
    const body = `
        <a href="/documents/aaaaaaaaaa/">A</a>
        <a href="https://example.test/documents/bbbbbbbbbb/#chunk-2">B</a>
        <a href="/documents/cccccccccc?x=1">C</a>
        <a href="/collections/not-a-document/">D</a>
    `;

    assert.deepEqual(extractDocumentNanoids(body), ["aaaaaaaaaa", "bbbbbbbbbb", "cccccccccc"]);
});

test("warns about body constructs the CSP blocks", () => {
    assert.deepEqual(bodyContractWarnings("<p>Clean</p>"), []);
    assert.deepEqual(bodyContractWarnings('<img src="/x.png"><script>x()</script>'), ["img", "script"]);
    assert.deepEqual(bodyContractWarnings('<p style="color:red">X</p>'), ["style attribute"]);
    assert.deepEqual(bodyContractWarnings("<style>p{}</style><iframe></iframe><form></form>"), ["iframe", "form"]);
});
