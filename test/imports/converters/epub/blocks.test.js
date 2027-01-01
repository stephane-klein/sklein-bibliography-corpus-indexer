import assert from "node:assert/strict";
import test from "node:test";

import { convert } from "../epub-book.js";
import { excludes, includes } from "../helpers.js";

const long = `<p>${"Une phrase du livre. ".repeat(30)}</p>`;
const CSS = `
    .c { text-align: center; }
    .u { text-transform: uppercase; }
    .b { font-weight: bold; }
    .q { margin: 0 3em; }
`;

// roleOf(text) gives the role of a block. The other blocks are normal.
async function convertPage(html, roleByText) {
    const requests = [];
    const llm = {
        model: "test",
        checkBudget: () => {},
        askJson: async ({ user }) => {
            if (user.callouts) return { data: { titles: {} }, cost: 0 };

            requests.push(user);

            const labelled = user.blocks.filter(({ id }) => id);

            return {
                data: { roles: Object.fromEntries(labelled.map(({ id, text }) => [id, roleByText[text] ?? "normal"])) },
                cost: 0,
            };
        },
    };
    const { texts, report } = await convert(
        { "a.xhtml": `<h1>Chapitre</h1>${html}${long}` },
        [["Chapitre", "a.xhtml"]],
        {
            css: CSS,
            llm,
        },
    );

    return { text: texts[0].replaceAll("\u00a0", " "), report, blocks: requests[0].blocks };
}

test("describes the style of the letters of a block", async () => {
    const { blocks } = await convertPage('<p class="c"><span class="u b">Une loi</span></p><p>Texte.</p>', {});

    assert.deepEqual(blocks[0], { id: "1", text: "Une loi", style: "align center, bold, capitals", class: "c" });
    assert.deepEqual(blocks[1], { id: "2", text: "Texte." });
});

test("writes each callout in its own box, and joins neighbours", async () => {
    const { text, report } = await convertPage(
        '<p class="c">LOI UN</p><p>Texte.</p><p class="c">LOI DEUX</p><p class="c">SUITE</p>',
        { "LOI UN": "callout", "LOI DEUX": "callout", SUITE: "callout" },
    );

    includes(text, "> [!ENCADRÉ]\n>\n> LOI UN\n\nTexte.");
    includes(text, "> [!ENCADRÉ]\n>\n> LOI DEUX\n>\n> SUITE");
    assert.equal(report.structure.llm_callouts, 3);
});

test("removes a page number, but only a lone number", async () => {
    const { text, report } = await convertPage("<p>xii</p><p>Suite 9</p><p>42</p>", {
        xii: "page_number",
        "Suite 9": "page_number",
        42: "page_number",
    });

    excludes(text, "42");
    includes(text, "Suite 9");
    assert.deepEqual(report.removed_page_numbers, ["xii", "42"]);
    assert.equal(report.words.missing_count, 0);
});

test("changes list items into a list, with its numbers", async () => {
    const { text } = await convertPage("<p>– Un</p><p>– Deux</p><p>Texte.</p><p>3. Trois</p><p>4. Quatre</p>", {
        "– Un": "list_item",
        "– Deux": "list_item",
        "3. Trois": "list_item",
        "4. Quatre": "list_item",
    });

    assert.match(text, /^- +Un\n- +Deux$/mu);
    assert.match(text, /^3\. +Trois\n4\. +Quatre$/mu);
});

test("the answer of the model replaces the rule on the style", async () => {
    const { text } = await convertPage('<p class="q">Un passage.</p><div class="q"><p>Un autre.</p></div>', {});

    excludes(text, ">");
});

test("the tags keep their role", async () => {
    const { text, blocks } = await convertPage("<h2>Titre</h2><blockquote><p>Cité.</p></blockquote><p>Fin.</p>", {});

    includes(text, "## Titre");
    includes(text, "> Cité.");
    assert.deepEqual(blocks[0], { heading: "Titre" });
    assert.ok(!blocks.some(({ text: blockText }) => blockText === "Cité."));
});

test("gives one level to the headings of one style, and reports the other roles", async () => {
    const { text, report } = await convertPage(
        '<p class="b">Un</p><p>t</p><p class="b">Deux</p><p>t</p><p class="b">Trois</p><p>t</p><p class="b">Quatre</p>',
        { Un: "heading_2", Deux: "heading_2", Trois: "heading_3", Quatre: "normal" },
    );

    for (const title of ["Un", "Deux", "Trois"]) assert.match(text, new RegExp(`^## ${title}$`, "mu"));

    assert.deepEqual(report.style_conflicts, [
        { style: "bold", class: "b", roles: { heading: 3, normal: 1 }, examples: ["normal: Quatre"] },
    ]);
});

test("keeps a long block that the model calls a heading", async () => {
    const sentence = "Une phrase longue du livre. ".repeat(9).trim();
    const { text } = await convertPage(`<p id="x">${sentence}</p>`, {
        [`${sentence.slice(0, 160).trimEnd()} … ${sentence.slice(-60).trimStart()}`]: "heading_1",
    });

    excludes(text, "## ");
});

test("removes the whole marker of a number in brackets", async () => {
    const { text } = await convertPage("<p>(1.) Un</p><p>(2.) Deux</p>", {
        "(1.) Un": "list_item",
        "(2.) Deux": "list_item",
    });

    assert.match(text, /^1\. +Un\n2\. +Deux$/mu);
});

test("does not make a callout of an ordinary paragraph", async () => {
    const { text } = await convertPage("<p>Une loi.</p>", { "Une loi.": "callout" });

    excludes(text, "ENCADRÉ");
});

test("gives the same level to two titles that differ only by the italic", async () => {
    const { text } = await convertPage('<p class="b">Un</p><p>t</p><p class="b"><em>Deux</em></p>', {
        Un: "heading_1",
        Deux: "heading_2",
    });

    includes(text, "## Un");
    assert.match(text, /^## \*?Deux/mu);
});

test("puts a title below the heading of its chapter, without a gap", async () => {
    const { text } = await convertPage('<h2>Partie</h2><p class="b">Un</p><p>t</p>', { Un: "heading_3" });

    includes(text, "## Partie");
    assert.match(text, /^### Un$/mu);
});

test("a label above a title does not move the next titles", async () => {
    const { text } = await convertPage(
        '<p class="c">Livre I</p><p class="b">Un</p><p>t</p><h2>Partie</h2><p class="b">Deux</p>',
        {
            "Livre I": "pre_title",
            Un: "heading_1",
            Deux: "heading_1",
        },
    );

    for (const heading of ["## Livre I", "## Un", "## Partie", "### Deux"]) {
        assert.match(text, new RegExp(`^${heading}$`, "mu"));
    }
});

test("does not make a callout of a note that stays in the text", async () => {
    const { text } = await convertPage('<p class="c"><a href="#absent">[b.]</a> Une note.</p>', {
        "[b.] Une note.": "callout",
    });

    includes(text, "Une note.");
    excludes(text, "ENCADRÉ");
});

test("removes the notes of each document of a section", async () => {
    const { texts } = await convert(
        {
            "a.xhtml": `<h1>Chapitre</h1><p>Texte<a id="c1" href="b.xhtml#n1">1</a>.</p>${long}`,
            "b.xhtml": '<p><a id="n1" href="a.xhtml#c1">1</a> Une note unique.</p>',
        },
        [["Chapitre", "a.xhtml"]],
    );

    includes(texts[0], "[^1]: Une note unique.");
    assert.equal(texts[0].split("Une note unique.").length, 2);
});
