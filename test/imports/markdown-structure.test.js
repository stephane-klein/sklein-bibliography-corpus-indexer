import assert from "node:assert/strict";
import test from "node:test";

import { convert } from "./converters/epub-book.js";

// roles gives the answer of the model: text -> role. The other blocks are normal. Without roles, there is no model.
async function convertPage(html, css, roles = null) {
    let blocks = [];
    const llm = roles && {
        model: "test",
        checkBudget: () => {},
        askJson: async ({ user }) => {
            blocks = user.blocks;

            return {
                data: { roles: Object.fromEntries(blocks.map(({ id, text }) => [id, roles[text] ?? "normal"])) },
                cost: 0,
            };
        },
    };
    const { texts, report } = await convert({ "chapter.xhtml": html }, [["Chapitre", "chapter.xhtml"]], { css, llm });

    return { markdown: markdownBody(texts[0]), report, blocks };
}

const markdownBody = (content) => content.slice(content.indexOf("# ")).replaceAll("\u00a0", " ");

const BODY =
    "Un paragraphe ordinaire du corps du livre qui donne assez de texte pour fixer le style courant du document.";

test("detects a quote container and its attribution from computed CSS without semantic class names", async () => {
    const { markdown, report } = await convertPage(
        `
        <p class="body">${BODY}</p>
        <div class="box-a">
          <p class="body">Premier paragraphe cite.</p>
          <p class="body">Second paragraphe cite.</p>
          <p class="line-b">Un Auteur</p>
        </div>
        <p class="body">${BODY}</p>
        `,
        `
            p.body { font-size: 16px; margin: 0; text-align: justify; }
            .box-a { margin-left: 3em; margin-right: 3em; }
            .line-b { font-size: 12px; margin: 0; text-align: right; }
            `,
    );

    assert.match(markdown, /> Premier paragraphe cite\.\n>\n> Second paragraphe cite\.\n>\n> — Un Auteur/);
    assert.equal(report.structure.attributions, 1);
});

test("groups consecutive visually indented paragraphs into one blockquote", async () => {
    const { markdown } = await convertPage(
        `
        <p class="body">${BODY}</p>
        <p class="q">Premiere ligne.</p>
        <p class="q">Deuxieme ligne.</p>
        <p class="by">Un Auteur</p>
        <p class="body">${BODY}</p>
        `,
        `
            p.body { font-size: 16px; margin: 0; text-align: justify; }
            .q { font-size: small; margin-left: 2em; margin-right: 2em; }
            .by { font-size: 10px; margin: 0; text-align: right; }
            `,
    );

    assert.match(markdown, /> Premiere ligne\.\n>\n> Deuxieme ligne\.\n>\n> — Un Auteur/);
    assert.doesNotMatch(markdown, /^Un Auteur$/m);
});

test("does not treat the first-line text indent of body paragraphs as a quote", async () => {
    const { markdown, report } = await convertPage(
        `
        <p class="body">${BODY}</p>
        <p class="body">${BODY}</p>
        `,
        "p.body { font-size: 16px; margin: 0; text-align: justify; text-indent: 4%; }",
    );

    assert.doesNotMatch(markdown, /^>/m);
    assert.equal(report.unclear_blocks, 0);
});

test("keeps an ambiguous indented block as a paragraph until the LLM role resolves it", async () => {
    const html = `
        <p class="body">${BODY}</p>
        <p class="shifted">Passage decale.</p>
        <p class="body">${BODY}</p>
    `;
    const styles = "p.body { font-size: 16px; margin: 0; } .shifted { margin-left: 1em; }";
    const unchanged = await convertPage(html, styles);

    assert.equal(unchanged.report.unclear_blocks, 1);

    assert.match(unchanged.markdown, /^Passage decale\.$/m);
    assert.doesNotMatch(unchanged.markdown, /^>/m);

    const { markdown, report, blocks } = await convertPage(html, styles, { "Passage decale.": "quote" });

    assert.match(markdown, /^> Passage decale\.$/m);
    assert.deepEqual(
        blocks.map(({ style }) => style),
        [undefined, "left margin 1em", undefined],
    );
    assert.equal(report.structure.llm_quotes, 1);
});

test("keeps an ambiguous heading as a paragraph until the LLM role resolves it", async () => {
    const html = `
        <p class="body">${BODY}</p>
        <p class="big">Titre de section</p>
        <p class="body">${BODY}</p>
    `;
    const styles =
        "p.body { font-size: 16px; font-weight: normal; margin: 0; } .big { font-weight: bold; font-size: 110%; margin: 0; }";
    const unchanged = await convertPage(html, styles);

    assert.equal(unchanged.report.unclear_blocks, 1);

    assert.match(unchanged.markdown, /^Titre de section$/m);

    const { markdown, report, blocks } = await convertPage(html, styles, { "Titre de section": "heading_1" });

    assert.match(markdown, /^## Titre de section$/m);
    assert.deepEqual(
        blocks.map(({ style }) => style),
        [undefined, "font size 1.1, bold", undefined],
    );
    assert.equal(report.structure.llm_headings, 1);
});
