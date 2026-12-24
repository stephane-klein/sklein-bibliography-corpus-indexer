import assert from "node:assert/strict";
import test from "node:test";

import { convertPreparedBook, prepareBookMarkdown } from "../../src/lib/server/imports/markdown/book.js";

const page = (html) => `<!doctype html><html><body>${html}</body></html>`;

const tocEntry = (title, href, index) => {
    const section = String(index).padStart(2, "0");

    return { title, slug: `${section}-section`, path: `${section}-section`, href };
};

const CONFIG = { max_split_depth: 1, max_line_length: 120 };

function makeBook(html, stylesheets = []) {
    return {
        kind: "epub",
        opfDir: "",
        entries: {},
        spineHrefs: ["chapter.xhtml"],
        stylesheets,
        endAnchor: null,
        readText: () => page(html),
        readBytes: () => new Uint8Array(),
    };
}

function prepare(html, stylesheets = []) {
    return prepareBookMarkdown({
        book: makeBook(html, stylesheets),
        config: CONFIG,
        toc: [tocEntry("Chapitre", "chapter.xhtml", 1)],
        sourceFileName: "test.epub",
    });
}

const markdownBody = (content) => content.slice(content.indexOf("# ")).replaceAll("\u00a0", " ");

const BODY =
    "Un paragraphe ordinaire du corps du livre qui donne assez de texte pour fixer le style courant du document.";

test("detects a quote container and its attribution from computed CSS without semantic class names", () => {
    const prepared = prepare(
        `
        <p class="body">${BODY}</p>
        <div class="box-a">
          <p class="body">Premier paragraphe cite.</p>
          <p class="body">Second paragraphe cite.</p>
          <p class="line-b">Un Auteur</p>
        </div>
        <p class="body">${BODY}</p>
        `,
        [
            `
            p.body { font-size: 16px; margin: 0; text-align: justify; }
            .box-a { margin-left: 3em; margin-right: 3em; }
            .line-b { font-size: 12px; margin: 0; text-align: right; }
            `,
        ],
    );
    const content = convertPreparedBook(prepared).files[0].content;
    const markdown = markdownBody(content);

    assert.match(markdown, /> Premier paragraphe cite\.\n>\n> Second paragraphe cite\.\n>\n> — Un Auteur/);
    assert.equal(prepared.structureState.diagnostics.attributions, 1);
});

test("groups consecutive visually indented paragraphs into one blockquote", () => {
    const prepared = prepare(
        `
        <p class="body">${BODY}</p>
        <p class="q">Premiere ligne.</p>
        <p class="q">Deuxieme ligne.</p>
        <p class="by">Un Auteur</p>
        <p class="body">${BODY}</p>
        `,
        [
            `
            p.body { font-size: 16px; margin: 0; text-align: justify; }
            .q { font-size: small; margin-left: 2em; margin-right: 2em; }
            .by { font-size: 10px; margin: 0; text-align: right; }
            `,
        ],
    );
    const markdown = markdownBody(convertPreparedBook(prepared).files[0].content);

    assert.match(markdown, /> Premiere ligne\.\n>\n> Deuxieme ligne\.\n>\n> — Un Auteur/);
    assert.doesNotMatch(markdown, /^Un Auteur$/m);
});

test("does not treat the first-line text indent of body paragraphs as a quote", () => {
    const prepared = prepare(
        `
        <p class="body">${BODY}</p>
        <p class="body">${BODY}</p>
        `,
        ["p.body { font-size: 16px; margin: 0; text-align: justify; text-indent: 4%; }"],
    );
    const markdown = markdownBody(convertPreparedBook(prepared).files[0].content);

    assert.doesNotMatch(markdown, /^>/m);
    assert.equal(prepared.structureState.candidates.length, 0);
});

test("keeps an ambiguous indented block as a paragraph until the LLM role resolves it", () => {
    const html = `
        <p class="body">${BODY}</p>
        <p class="shifted">Passage decale.</p>
        <p class="body">${BODY}</p>
    `;
    const styles = ["p.body { font-size: 16px; margin: 0; } .shifted { margin-left: 1em; }"];
    const prepared = prepare(html, styles);

    assert.equal(prepared.structureState.candidates.length, 1);
    assert.equal(prepared.structureState.candidates[0].kind, "quote");
    assert.equal(prepared.structureState.candidates[0].id, "c1");

    const unchanged = markdownBody(convertPreparedBook(prepared).files[0].content);
    assert.match(unchanged, /^Passage decale\.$/m);
    assert.doesNotMatch(unchanged, /^>/m);

    const resolved = prepare(html, styles);
    const markdown = markdownBody(
        convertPreparedBook(resolved, { roles: new Map([["c1", "quote"]]) }).files[0].content,
    );

    assert.match(markdown, /^> Passage decale\.$/m);
    assert.equal(resolved.structureState.diagnostics.llm_quotes, 1);
});

test("keeps an ambiguous heading as a paragraph until the LLM role resolves it", () => {
    const html = `
        <p class="body">${BODY}</p>
        <p class="big">Titre de section</p>
        <p class="body">${BODY}</p>
    `;
    const styles = [
        "p.body { font-size: 16px; font-weight: normal; margin: 0; } .big { font-weight: bold; font-size: 110%; margin: 0; }",
    ];
    const prepared = prepare(html, styles);

    assert.equal(prepared.structureState.candidates.length, 1);
    assert.equal(prepared.structureState.candidates[0].kind, "heading");

    const unchanged = markdownBody(convertPreparedBook(prepared).files[0].content);
    assert.match(unchanged, /^Titre de section$/m);

    const resolved = prepare(html, styles);
    const markdown = markdownBody(
        convertPreparedBook(resolved, { roles: new Map([["c1", "heading_1"]]) }).files[0].content,
    );

    assert.match(markdown, /^## Titre de section$/m);
    assert.equal(resolved.structureState.diagnostics.llm_headings, 1);
});
