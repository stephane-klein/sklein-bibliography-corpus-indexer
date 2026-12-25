import assert from "node:assert/strict";
import test from "node:test";

import { convertBookToMarkdown } from "../../src/lib/server/imports/markdown/book.js";
import { htmlToMarkdown } from "../../src/lib/server/imports/markdown/html-to-markdown.js";

const page = (html) => `<!doctype html><html><body>${html}</body></html>`;

const tocEntry = (title, href, index) => {
    const section = String(index).padStart(2, "0");

    return { title, slug: `${section}-section`, path: `${section}-section`, href };
};

function convertBook(pages, toc, config = { max_split_depth: 1, max_line_length: 120 }) {
    const book = {
        kind: "epub",
        opfDir: "",
        entries: {},
        spineHrefs: Object.keys(pages),
        endAnchor: null,
        readText: (href) => pages[href],
        readBytes: () => new Uint8Array(),
    };

    return convertBookToMarkdown({ book, config, toc, sourceFileName: "test.epub" });
}

function convertPage(html, title = "Chapitre") {
    const converted = convertBook({ "chapter.xhtml": page(html) }, [tocEntry(title, "chapter.xhtml", 1)]);

    return converted.files[0].content;
}

const markdownBody = (content) => content.slice(content.indexOf("# ")).replaceAll("\u00a0", " ");

test("maps the Flammarion/Pixellence classes to headings, quotes and attributions", () => {
    const content = convertPage(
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
    assert.match(markdown, /^## AVANT-PROPOS$/m);
    assert.match(markdown, /^### 1\. Esthétique et politique$/m);
    assert.match(markdown, /> Une citation\.\n>\n> — Gilles DELEUZE/);
    assert.match(markdown, /> Ligne une, {2}\n> Ligne deux\.\n>\n> — \(Édith Piaf\.\)/);
    assert.match(markdown, /^#### a\) La grammatisation$/m);
});

test("starts class-based section headings at level two without a pre-title", () => {
    const content = convertPage(`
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

test("keeps native heading levels between TOC anchors and the relative heading scale", () => {
    const content = convertPage(`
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

test("keeps multi-paragraph quotes in one blockquote and leaves citations outside quotes alone", () => {
    const content = convertPage(`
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

test("converts consecutive bullet-glyph paragraphs into a Markdown list", () => {
    const content = convertPage(`
        <p>Je soutiendrai dans tout ce qui suit que</p>
        <p class="txt_courant_justif">•\u00a0premier point avec <i>Kehre</i>.</p>
        <p class="txt_courant_justif">• second point avec <em>Gestell</em>.</p>
        <p>Suite du texte.</p>
    `);
    const markdown = markdownBody(content);

    assert.match(
        markdown,
        /Je soutiendrai dans tout ce qui suit que\n\n-\s+premier point avec _Kehre_\.\n-\s+second point avec _Gestell_\.\n\nSuite du texte\./,
    );
    assert.doesNotMatch(markdown, /•/);
});

test("leaves an isolated bullet paragraph as text", () => {
    const content = convertPage(`
        <p>Avant.</p>
        <p>• point unique.</p>
        <p>Après.</p>
    `);
    const markdown = markdownBody(content);

    assert.match(markdown, /Avant\.\n\n• point unique\.\n\nAprès\./);
});

test("keeps an existing semantic list unchanged", () => {
    const content = convertPage(`
        <ul>
          <li>premier point</li>
          <li>second point</li>
        </ul>
    `);
    const markdown = markdownBody(content);

    assert.match(markdown, /-\s+premier point\n-\s+second point/);
});

test("drops the residual period from footnote definitions", () => {
    const converted = convertBook(
        {
            "chapter.xhtml": page(`
                <p>Texte<a href="notes.xhtml#N1" id="ap_N1"><sup>1</sup></a>.</p>
            `),
            "notes.xhtml": page(`
                <div class="div-defnotes">
                  <div class="div-ntb">
                    <p class="ntb-txt-j"><a href="chapter.xhtml#ap_N1" id="N1"><span class="ntb-num">1</span></a>. Une note.</p>
                    <p class="retour"><a href="chapter.xhtml#ap_N1" id="RetN1"><span class="retournotes">▲</span> Retour au texte</a></p>
                  </div>
                </div>
            `),
        },
        [tocEntry("Chapitre", "chapter.xhtml", 1), tocEntry("Notes", "notes.xhtml", 2)],
    );
    const chapter = converted.files.find((file) => file.path === "01-section.md").content;

    assert.match(chapter, /Texte\[\^1\]\./);
    assert.match(chapter, /\[\^1\]: Une note\./);
    assert.doesNotMatch(chapter, /\[\^1\]: \./);
});

test("keeps the body of a parent section that also has children", () => {
    const converted = convertBook(
        {
            "book.xhtml": page(`
                <h1 id="parent">Partie parente</h1>
                <p>Texte de la partie parente.</p>
                <h2 id="child">Chapitre enfant</h2>
                <p>Texte de l'enfant.</p>
            `),
        },
        [
            {
                title: "Partie parente",
                slug: "partie-parente",
                path: "partie-parente",
                href: "book.xhtml#parent",
                children: [
                    {
                        title: "Chapitre enfant",
                        slug: "1-chapitre-enfant",
                        path: "partie-parente/1-chapitre-enfant",
                        href: "book.xhtml#child",
                    },
                ],
            },
        ],
        { max_split_depth: 2, max_line_length: 120 },
    );

    const parent = converted.files.find((file) => file.path === "partie-parente/00-index.md");

    assert.ok(parent);
    assert.match(parent.content, /# Partie parente\n\nTexte de la partie parente\./);
    assert.match(
        converted.files.find((file) => file.path === "partie-parente/1-chapitre-enfant.md").content,
        /Texte de l'enfant/,
    );
});

test("converts a callout HTML block into a Markdown callout", () => {
    const markdown = htmlToMarkdown(
        '<aside class="callout" data-callout="encadre"><p>Un <em>mot</em>.</p><p>Deux.</p></aside>',
        { maxLineLength: 0 },
    );

    assert.equal(markdown, "> [!ENCADRÉ]\n>\n> Un _mot_.\n>\n> Deux.");
});
