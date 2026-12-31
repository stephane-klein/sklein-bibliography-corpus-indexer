import assert from "node:assert/strict";
import test from "node:test";

import { htmlToMarkdown } from "../../src/lib/server/imports/converters/epub/html-to-markdown.js";
import { convert } from "./converters/epub-book.js";

const convertChapters = async (chapters, toc) => (await convert(chapters, toc)).texts;

async function convertPage(html, title = "Chapitre") {
    const [content] = await convertChapters({ "chapter.xhtml": html }, [[title, "chapter.xhtml"]]);

    return content;
}

const markdownBody = (content) => content.slice(content.indexOf("# ")).replaceAll("\u00a0", " ");

test("maps the Flammarion/Pixellence classes to headings, quotes and attributions", async () => {
    const content = await convertPage(
        `
        <div class="div-part">
          <p class="part-n">I</p>
          <p class="part-tit">De la misère symbolique</p>
          <div class="div-exer">
            <p class="exer-txt-j">Il y a une nuit dans la nuit.</p>
            <p class="source-txt-j">Joë <span class="pc">BOUSQUET</span></p>
          </div>
          <div class="div-dev">
            <p class="pre-tit">A<span class="pc">VANT-PROPOS</span></p>
            <div class="div-niv1">
              <p class="niv1-int">1.&nbsp;Esthétique et politique</p>
              <p class="niv1-txt-j">Un paragraphe.</p>
              <div class="div-cita">
                <p class="cita-txt-j">Une citation.</p>
                <p class="source-txt-j">Gilles <span class="pc">DELEUZE</span></p>
              </div>
              <div class="div-cita">
                <div class="div-stroplg">
                  <p class="verslg">Ligne une,</p>
                  <p class="verslg">Ligne deux.</p>
                </div>
                <p class="source-txt-j">(Édith Piaf.)</p>
              </div>
              <div class="div-niv2">
                <p class="niv2-int">a)&nbsp;La grammatisation</p>
                <p class="niv2-txt-j">Texte.</p>
              </div>
            </div>
          </div>
        </div>
        `,
        "I - De la misère symbolique",
    );
    const markdown = markdownBody(content);

    assert.match(markdown, /^# I - De la misère symbolique$/m);
    assert.equal((markdown.match(/De la misère symbolique/g) ?? []).length, 1);
    assert.match(markdown, /> Il y a une nuit dans la nuit\.\n>\n> — Joë BOUSQUET/);
    assert.match(markdown, /^## Avant-propos$/m);
    assert.match(markdown, /^### 1\. Esthétique et politique$/m);
    assert.match(markdown, /> Une citation\.\n>\n> — Gilles DELEUZE/);
    assert.match(markdown, /> Ligne une, {2}\n> Ligne deux\.\n>\n> — \(Édith Piaf\.\)/);
    assert.match(markdown, /^#### a\) La grammatisation$/m);
});

test("starts class-based section headings at level two without a pre-title", async () => {
    const content = await convertPage(`
        <div class="div-niv1">
          <p class="niv1-int">Section</p>
          <p class="niv1-txt-j">Texte.</p>
          <div class="div-niv2">
            <p class="niv2-int">Sous-section</p>
            <p class="niv2-txt-j">Plus.</p>
          </div>
        </div>
    `);
    const markdown = markdownBody(content);

    assert.match(markdown, /^## Section$/m);
    assert.match(markdown, /^### Sous-section$/m);
});

test("keeps native heading levels between TOC anchors and the relative heading scale", async () => {
    const content = await convertPage(`
        <p>Introduction.</p>
        <h4>Section</h4>
        <p>Texte.</p>
        <h5>Détail</h5>
        <p>Fin.</p>
    `);
    const markdown = markdownBody(content);

    assert.match(markdown, /^## Section$/m);
    assert.match(markdown, /^### Détail$/m);
});

test("keeps multi-paragraph quotes in one blockquote and leaves citations outside quotes alone", async () => {
    const content = await convertPage(`
        <div class="div-cita">
          <p class="cita-txt-j">Premier paragraphe.</p>
          <p class="cita-txt-j">Second paragraphe.</p>
          <p class="source-txt-j">Auteur</p>
        </div>
        <p class="source-txt-j">Hors citation</p>
    `);
    const markdown = markdownBody(content);

    assert.match(markdown, /> Premier paragraphe\.\n>\n> Second paragraphe\.\n>\n> — Auteur/);
    assert.match(markdown, /^Hors citation$/m);
    assert.doesNotMatch(markdown, /— Hors citation/);
});

test("converts consecutive bullet-glyph paragraphs into a Markdown list", async () => {
    const content = await convertPage(`
        <p>Je soutiendrai dans tout ce qui suit que</p>
        <p class="txt_courant_justif">•\u00a0premier point avec <i>Kehre</i>.</p>
        <p class="txt_courant_justif">• second point avec <em>Gestell</em>.</p>
        <p>Suite du texte.</p>
    `);
    const markdown = markdownBody(content);

    assert.match(
        markdown,
        /Je soutiendrai dans tout ce qui suit que\n\n-\s+premier point avec \*Kehre\*\.\n-\s+second point avec \*Gestell\*\.\n\nSuite du texte\./,
    );
    assert.doesNotMatch(markdown, /•/);
});

test("leaves an isolated bullet paragraph as text", async () => {
    const content = await convertPage(`
        <p>Avant.</p>
        <p>• point unique.</p>
        <p>Après.</p>
    `);
    const markdown = markdownBody(content);

    assert.match(markdown, /Avant\.\n\n• point unique\.\n\nAprès\./);
});

test("keeps an existing semantic list unchanged", async () => {
    const content = await convertPage(`
        <ul>
          <li>premier point</li>
          <li>second point</li>
        </ul>
    `);
    const markdown = markdownBody(content);

    assert.match(markdown, /-\s+premier point\n-\s+second point/);
});

test("drops the residual period from footnote definitions", async () => {
    const [chapter] = await convertChapters(
        {
            "chapter.xhtml": `
                <p>Texte<a href="notes.xhtml#N1" id="ap_N1"><sup>1</sup></a>.</p>
            `,
            "notes.xhtml": `
                <div class="div-defnotes">
                  <div class="div-ntb">
                    <p class="ntb-txt-j"><a href="chapter.xhtml#ap_N1" id="N1"><span class="ntb-num">1</span></a>. Une note.</p>
                    <p class="retour"><a href="chapter.xhtml#ap_N1" id="RetN1"><span class="retournotes">▲</span> Retour au texte</a></p>
                  </div>
                </div>
            `,
        },
        [
            ["Chapitre", "chapter.xhtml"],
            ["Notes", "notes.xhtml"],
        ],
    );

    assert.match(chapter, /Texte\[\^1\]\./);
    assert.match(chapter, /\[\^1\]: Une note\./);
    assert.doesNotMatch(chapter, /\[\^1\]: \./);
});

test("keeps the body of a parent section that also has children", async () => {
    const [content] = await convertChapters(
        {
            "book.xhtml": `
                <h1 id="parent">Partie parente</h1>
                <p>Texte de la partie parente.</p>
                <h2 id="child">Chapitre enfant</h2>
                <p>Texte de l'enfant.</p>
            `,
        },
        [["Partie parente", "book.xhtml#parent", [["Chapitre enfant", "book.xhtml#child"]]]],
    );

    assert.match(
        markdownBody(content),
        /# Partie parente\n\nTexte de la partie parente\.\n\n## Chapitre enfant\n\nTexte de l'enfant\./,
    );
});

test("converts a callout HTML block into a Markdown callout", () => {
    const markdown = htmlToMarkdown(
        '<aside class="callout" data-callout="encadre"><p>Un <em>mot</em>.</p><p>Deux.</p></aside>',
    );

    assert.equal(markdown, "> [!ENCADRÉ]\n>\n> Un *mot*.\n>\n> Deux.");
});
