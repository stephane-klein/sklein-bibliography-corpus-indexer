// Tests of the EPUB converter on small books. No paid model call.

import assert from "node:assert/strict";
import { test } from "node:test";
import { strToU8 } from "fflate";

import { parseYaml } from "../../../src/lib/server/imports/converters/lib/yaml.js";
import { convert } from "./epub-book.js";
import { excludes, includes } from "./helpers.js";

const LONG_TEXT = "Une phrase du livre. ".repeat(30);
const long = `<p>${LONG_TEXT}</p>`;

test("links the notes that are plain text", async () => {
    const { texts, paths, report } = await convert(
        {
            "a.xhtml": `<h1>Un [1]</h1><p>Texte [2] de 1998 [1998].</p>${long}`,
            "b.xhtml": `<h1>Deux</h1><p>Texte [1].</p>${long}`,
            "n.xhtml":
                "<h1>Notes</h1><h2>Un</h2><p>[1] Note A.</p><p>[2] Note B [1998].</p><h2>Deux</h2><p>[1] Note C.</p>",
        },
        [
            ["Un [1]", "a.xhtml"],
            ["Deux", "b.xhtml"],
            ["Notes", "n.xhtml"],
        ],
    );

    assert.deepEqual(paths, ["markdown/1-un.md", "markdown/2-deux.md"]);
    includes(texts[0], "title: Un\n");
    includes(texts[0], "# Un[^1]\n");
    includes(texts[0], "Texte [^2] de 1998 \\[1998\\].");
    includes(texts[0], "[^1]: Note A.\n\n[^2]: Note B \\[1998\\].");
    includes(texts[1], "[^1]: Note C.");
    assert.equal(report.linked_plain_notes, 3);
    assert.equal(report.words.missing_count, 0);
});

test("keeps plain notes when the numbers do not agree", async () => {
    const { texts, report } = await convert(
        {
            "a.xhtml": `<h1>Un</h1><p>Texte [1].</p>${long}`,
            "n.xhtml": "<h1>Notes</h1><p>[1] Note A.</p><p>[2] Note B.</p>",
        },
        [
            ["Un", "a.xhtml"],
            ["Notes", "n.xhtml"],
        ],
    );

    includes(texts[0], "Texte \\[1\\].");
    includes(texts[1], "Note B.");
    assert.equal(report.unlinked_notes, 2);
});

test("two chapters can use the same note address", async () => {
    const chapter = (title, note) =>
        `<h1>${title}</h1><p>Texte<a id="c1" href="#n1">1</a>.</p>${long}<p><a id="n1" href="#c1">1</a> ${note}</p>`;
    const { texts } = await convert({ "a.xhtml": chapter("Un", "Note A."), "b.xhtml": chapter("Deux", "Note B.") }, [
        ["Un", "a.xhtml"],
        ["Deux", "b.xhtml"],
    ]);

    includes(texts[0], "[^1]: Note A.");
    includes(texts[1], "[^1]: Note B.");
    assert.equal(texts[0].split("Note A.").length, 2);
});

test("keeps every part of a long note", async () => {
    const { texts, report } = await convert(
        {
            "a.xhtml": `<h1>Un</h1><p>Texte<a id="c1" href="#n1">1</a> et<a id="c2" href="#n2">2</a>.</p>${long}
                <div class="footnote"><p><a id="n1" href="#c1">1</a> Début.</p><table><tr><td>A</td><td>B</td></tr></table><p>Fin.</p></div>
                <dl><dt><a id="n2" href="#c2">2</a></dt><dd>Autre note.</dd></dl>`,
        },
        [["Un", "a.xhtml"]],
    );

    includes(texts[0], "[^1]: Début.\n\n    | A | B |\n    | --- | --- |\n\n    Fin.");
    includes(texts[0], "[^2]: Autre note.");
    assert.equal(texts[0].split("Autre note.").length, 2);
    assert.equal(report.words.missing_count, 0);
});

test("adds a chapter that the table of contents forgets", async () => {
    const chapter = (title) => `<h1>${title}</h1>${long}<h2 id="s">Suite de ${title}</h2>${long}`;
    const { paths, texts, report } = await convert(
        {
            "a.xhtml": chapter("Un"),
            "b.xhtml": `<p>Deux</p>${long}<h2 id="t">Suite</h2>${long}`,
            "c.xhtml": chapter("Trois"),
        },
        [
            ["Un", "a.xhtml"],
            ["Suite de Un", "a.xhtml#s"],
            ["Suite", "b.xhtml#t"],
            ["Trois", "c.xhtml"],
        ],
    );

    assert.deepEqual(paths, ["markdown/1-un.md", "markdown/2-deux.md", "markdown/3-trois.md"]);
    includes(texts[0], "\n## Suite de Un\n");
    includes(texts[1], "# Deux\n\nUne phrase");
    assert.deepEqual(report.added_chapters, ["Deux"]);
});

test("a chapter number takes the title below it", async () => {
    const { paths, texts } = await convert(
        { "a.xhtml": `<h1 id="n">CHAPITRE I.</h1><h2 id="t">La monnaie</h2>${long}<h3>Une suite</h3>${long}` },
        [["CHAPITRE I.", "a.xhtml#n", [["La monnaie", "a.xhtml#t"]]]],
    );

    assert.deepEqual(paths, ["markdown/1-chapitre-i-la-monnaie.md"]);
    includes(texts[0], "# Chapitre I - La monnaie\n\nUne phrase");
    includes(texts[0], "\n## Une suite\n");
});

test("cuts a very long section and writes its index", async () => {
    const veryLong = `<p>${LONG_TEXT.repeat(70)}</p>`;
    const { paths, files } = await convert(
        {
            "a.xhtml": `<h1 id="p">Partie</h1><h2 id="a">A</h2>${veryLong}<h2 id="b">B</h2>${veryLong}`,
            "b.xhtml": `<h1>Fin</h1>${long}<h2 id="c">C</h2>${long}`,
        },
        [
            [
                "Partie",
                "a.xhtml#p",
                [
                    ["A", "a.xhtml#a"],
                    ["B", "a.xhtml#b"],
                ],
            ],
            ["Fin", "b.xhtml", [["C", "b.xhtml#c"]]],
        ],
    );

    assert.deepEqual(paths, [
        "markdown/1-partie/00-index.md",
        "markdown/1-partie/1-a.md",
        "markdown/1-partie/2-b.md",
        "markdown/2-fin.md",
    ]);

    const toc = parseYaml(files.get("toc.yaml"));
    assert.deepEqual(
        toc.toc.map((node) => node.path),
        ["1-partie", "2-fin"],
    );
    assert.equal(parseYaml(files.get("config.yaml")).bibliography.source_kind, "epub");
});

test("removes the useless pages and their images", async () => {
    const image = strToU8("image");
    const { paths, files, report } = await convert(
        {
            "cover.xhtml": '<p><img src="cover.png"/></p>',
            "title.xhtml": "<h1>Un livre</h1><p>Un éditeur</p>",
            "toc.xhtml": `<h1>Table des matières</h1>${long}`,
            "a.xhtml": `<h1>Un</h1>${long}<p>Avant<span>[pg 12]</span> après.</p><p><img src="figure.png" alt="Une figure"/></p>`,
        },
        [
            ["Couverture", "cover.xhtml"],
            ["Un livre", "title.xhtml"],
            ["Table des matières", "toc.xhtml"],
            ["Un", "a.xhtml"],
        ],
        { files: { "OPS/cover.png": image, "OPS/figure.png": image } },
    );

    assert.deepEqual(paths, ["markdown/1-un.md"]);
    assert.ok(files.has("markdown/images/figure.png"));
    assert.ok(!files.has("markdown/images/cover.png"));
    includes(files.get("markdown/1-un.md"), "Avant après.");
    includes(files.get("markdown/1-un.md"), "![Une figure](images/figure.png)");
    assert.equal(report.removed_sections.length, 3);
});

test("the style sheet gives the quotations", async () => {
    const { texts } = await convert(
        { "a.xhtml": `<h1>Un</h1>${long}<p class="retrait">Une citation.</p><p class="auteur">Karl Marx</p>${long}` },
        [["Un", "a.xhtml"]],
        { css: ".retrait { margin-left: 3em; margin-right: 3em; }" },
    );

    includes(texts[0], "> Une citation.\n>\n> — Karl Marx");
});

test("the model gives the role of the blocks", async () => {
    const chapters = { "a.xhtml": `<h1>Un</h1>${long}<p class="x">Un sous-titre</p>${long}` };
    const toc = [["Un", "a.xhtml"]];
    const css = ".x { font-weight: bold; }";
    const values = new Map();
    const cache = { get: async (key) => values.get(key), set: async (key, value) => values.set(key, value) };
    let calls = 0;
    const createLlm = (role) => ({
        model: "test",
        checkBudget: () => {},
        askJson: async ({ user }) => {
            calls += 1;
            return {
                data: { roles: Object.fromEntries(user.blocks.map(({ id, style }) => [id, style ? role : "normal"])) },
                cost: 0.001,
            };
        },
    });

    const wrong = await convert(chapters, toc, { css, cache, llm: createLlm("unknown") });
    excludes(wrong.texts[0], "## Un sous-titre");
    assert.equal(wrong.report.role_errors.length, 1);

    const first = await convert(chapters, toc, { css, cache, llm: createLlm("heading_1") });
    const second = await convert(chapters, toc, { css, cache, llm: createLlm("heading_1") });
    includes(first.texts[0], "## Un sous-titre");
    assert.equal(second.texts[0], first.texts[0]);
    // The wrong answer is asked twice, and the cache gives the last one.
    assert.equal(calls, 3);
});
