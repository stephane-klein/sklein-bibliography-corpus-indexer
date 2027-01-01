import assert from "node:assert/strict";
import test from "node:test";

import { convert } from "../epub-book.js";
import { excludes, includes } from "../helpers.js";

const long = `<p>${"Une phrase du livre. ".repeat(30)}</p>`;
const CSS = `
    .t { font-size: 1em; }
    .i { font-style: italic; }
    .b { font-weight: bold; }
    .n { font-style: normal; }
    .wide { letter-spacing: 2.75pt; }
    .iwide { font-style: italic; letter-spacing: 2.75pt; }
`;
// A book that loses its spaces has many wide letters.
const manyWideLetters = `<p>${'<span class="t">mo</span><span class="wide">t</span>'.repeat(25)}<span class="t">fin.</span></p>`;

async function convertPage(html, css = CSS) {
    const { texts, report } = await convert(
        { "a.xhtml": `<h1>Chapitre</h1>${html}${long}` },
        [["Chapitre", "a.xhtml"]],
        { css },
    );

    return { text: texts[0], report };
}

test("adds the space that only the letter-spacing shows", async () => {
    const { text, report } = await convertPage(`${manyWideLetters}
        <p><span class="t">who encourage</span><span class="wide">d</span><span class="i">Systemantic</span><span class="iwide">s</span><span class="t">when it was</span></p>
        <p><span class="t">edition o</span><span class="wide">f</span><span class="i">Systemantic</span><span class="iwide">s</span><span class="t">, no change</span></p>
        <p><span class="t">Systemis</span><span class="wide">m</span><span class="t"> that</span></p>`);

    includes(text, "who encouraged *Systemantics* when it was");
    includes(text, "edition of *Systemantics*, no change");
    includes(text, "Systemism that");
    assert.equal(report.added_spaces, 28);
    assert.equal(report.words.missing_count, 0);
});

test("adds the lost space between two parts of a sentence", async () => {
    const { text } = await convertPage(`${manyWideLetters}
        <p><span class="b">Incompetence:</span><span class="t">Peter (1969),</span><span class="i">The Principle</span><span class="t">.</span></p>
        <p><span class="t">very far.</span><span class="t">Slowly J.</span><span class="t">K. Jerome</span></p>`);

    includes(text, "**Incompetence:** Peter (1969), *The Principle*.");
    includes(text, "very far. Slowly J.K. Jerome");
});

test("adds no space in a book that has no lost space", async () => {
    const { text, report } = await convertPage(
        '<p><span class="t">mo</span><span class="wide">t</span><span class="t">suite.</span><span class="t">Fin</span></p>',
    );

    includes(text, "motsuite.Fin");
    assert.equal(report.added_spaces, 0);
});

test("adds no space inside a word with wide letters", async () => {
    const { text } = await convertPage(
        `${manyWideLetters}<p>${[..."TITRE"].map((letter) => `<span class="wide">${letter}</span>`).join("")}</p>`,
    );

    includes(text, "TITRE");
});

test("writes the italic and the bold of the style sheet", async () => {
    const { text } = await convertPage(`
        <p>Un <span class="i">mot</span> et <span class="b">un autre</span>.</p>
        <p>Une <span class="i">suite </span><a id="x"></a><span class="i">de mots</span>.</p>
        <p>Un point<span class="i">.</span></p>`);

    includes(text, "Un *mot* et **un autre**.");
    includes(text, "Une *suite de mots*.");
    includes(text, "Un point.");
});

test("does not mark an emphasis twice", async () => {
    const { text } = await convertPage(
        '<p>Un <em class="n"><span class="i">mot</span></em> et <span class="i"><em>un autre</em></span>.</p>',
    );

    includes(text, "Un *mot* et *un autre*.");
});

test("keeps the style that covers a whole block for the analysis", async () => {
    const { text } = await convertPage('<p><span class="b">Un sous-titre</span></p>');

    excludes(text, "**");
});

test("keeps the space between two parts of a note", async () => {
    const { text } = await convertPage(`
        <p>Texte<a id="c1" href="#n1">1</a>.</p>
        <p><a id="n1" href="#c1">1</a> <span class="i">Titre</span> <span class="t">de la note.</span></p>`);

    includes(text, "[^1]: *Titre* de la note.");
});

test("reads a list whose bullets touch the text, also when it has a margin", async () => {
    const { text } = await convertPage(
        '<p class="q"><span>•Un point</span></p><p class="q"><span>•Un autre</span></p>',
        ".q { margin: 0 3em; }",
    );

    assert.match(text, /^- +Un point\n- +Un autre$/mu);
    excludes(text, ">");
});
