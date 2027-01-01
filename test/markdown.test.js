import assert from "node:assert/strict";
import test from "node:test";

import { renderMarkdown, renderSlide } from "../src/lib/server/markdown.js";

test("renders a footnote reference and its note", () => {
    const html = renderMarkdown("Texte[^1].\n\n[^1]: La note.");

    assert.match(html, /<sup class="footnote-ref">/);
    assert.match(html, /<a href="#fn1" id="fnref1">1<\/a>/);
    assert.match(html, /<section class="footnotes">/);
    assert.match(html, /<li id="fn1" class="footnote-item">/);
});

test("wraps a table in a scrollable container", () => {
    const html = renderMarkdown("| A | B |\n| --- | --- |\n| 1 | 2 |");

    assert.match(html, /<div class="table-wrap"><table>/);
    assert.match(html, /<\/table><\/div>/);
    assert.match(html, /<th>A<\/th>/);
});

test("escapes raw HTML instead of rendering it", () => {
    const html = renderMarkdown("<script>alert(1)</script>");

    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>/);
});

test("does not turn a javascript link into an anchor", () => {
    const html = renderMarkdown("[x](javascript:alert(1))");

    assert.doesNotMatch(html, /href=/);
});

test("defuses a link to a page of the source EPUB", () => {
    const html = renderMarkdown("Canals, [62](5682792182066254284_38194-h-2.htm.xhtml#Page_62).");

    assert.match(html, /<a class="page-ref">62<\/a>/);
    assert.doesNotMatch(html, /href=/);
});

test("keeps an external link whose path ends with .html", () => {
    const html = renderMarkdown("[exemple](https://example.com/page.html)");

    assert.match(html, /<a href="https:\/\/example\.com\/page\.html">exemple<\/a>/);
});

test("renders an empty source as an empty string", () => {
    assert.equal(renderMarkdown(""), "");
    assert.equal(renderMarkdown(null), "");
});

test("anchors a paragraph at its chunk", () => {
    const html = renderMarkdown("Intro.\n", {
        chunks: [{ chunk_index: 3, content: "Intro." }],
    });

    assert.match(html, /<p id="chunk-3" data-chunk-start="3" data-chunk-end="3">/);
    assert.match(html, /<a class="anchor-link" href="#chunk-3"/);
});

test("maps several chunks of one paragraph to the same block", () => {
    const html = renderMarkdown("First part. Second part.\n", {
        chunks: [
            { chunk_index: 0, content: "First part." },
            { chunk_index: 1, content: "Second part." },
        ],
    });

    assert.match(html, /id="chunk-0"/);
    assert.match(html, /data-chunk-start="0"/);
    assert.match(html, /data-chunk-end="1"/);
    assert.doesNotMatch(html, /id="chunk-1"/);
});

test("anchors a list at the chunk that starts inside it", () => {
    const html = renderMarkdown("- one\n- two\n", {
        chunks: [{ chunk_index: 4, content: "- one\n- two" }],
    });

    assert.match(html, /<ul id="chunk-4" data-chunk-start="4" data-chunk-end="4">/);
});

test("puts table anchor attributes on the scrollable wrapper", () => {
    const html = renderMarkdown("| A |\n| --- |\n| 1 |\n", {
        chunks: [{ chunk_index: 2, content: "| A |\n| --- |\n| 1 |" }],
    });

    assert.match(html, /<div class="table-wrap" id="chunk-2"/);
});

test("gives a heading a section anchor and its copy label", () => {
    const html = renderMarkdown("## Organisation du site\n\nTexte.\n", {
        labels: { heading: "Copier le lien vers cette section" },
    });

    assert.match(html, /<h2 id="section-organisation-du-site">/);
    assert.match(html, /href="#section-organisation-du-site"/);
    assert.match(html, /title="Copier le lien vers cette section"/);
});

test("removes accents from a heading anchor", () => {
    const html = renderMarkdown("## Décision générale\n");

    assert.match(html, /id="section-decision-generale"/);
});

test("deduplicates repeated heading anchors", () => {
    const html = renderMarkdown("## Notes\n\nA\n\n## Notes\n\nB\n");

    assert.match(html, /id="section-notes"/);
    assert.match(html, /id="section-notes-2"/);
});

test("avoids a heading slug that already exists", () => {
    const html = renderMarkdown("## Notes 2\n\n## Notes\n\n## Notes\n");

    assert.match(html, /id="section-notes-2"/);
    assert.match(html, /id="section-notes"/);
    assert.match(html, /id="section-notes-3"/);
});

test("can skip heading and paragraph anchors", () => {
    const html = renderMarkdown("## Title\n\nText.\n", { anchors: false });

    assert.doesNotMatch(html, /anchor-link/);
    assert.doesNotMatch(html, /id="section-/);
    assert.match(html, /<h2>Title<\/h2>/);
});

test("anchors a footnote definition on its rendered paragraph", () => {
    const html = renderMarkdown("Texte[^1].\n\n[^1]: La note.\n", {
        chunks: [
            { chunk_index: 0, content: "Texte[^1]." },
            { chunk_index: 1, content: "[^1]: La note." },
        ],
    });

    assert.match(html, /id="chunk-0"/);
    assert.match(html, /id="chunk-1"/);
});

test("prepends a timecode badge when the chunk text has no marker", () => {
    const html = renderMarkdown("Bonjour.\n", {
        chunks: [{ chunk_index: 0, content: "Bonjour.", start_seconds: 3 }],
        videoUrl: "https://www.youtube.com/watch?v=nurQ-jxwM7s",
        labels: { timecode: (time) => `Ouvrir la vidéo à ${time}` },
    });

    assert.match(html, /data-timecode="3"/);
    assert.match(html, /<a class="timecode" href="https:\/\/www\.youtube\.com\/watch\?v=nurQ-jxwM7s&amp;t=3s"/);
    assert.match(html, /title="Ouvrir la vidéo à 0:03"/);
    assert.match(html, />0:03<\/a> Bonjour\./);
});

test("replaces a leading marker instead of duplicating it", () => {
    const html = renderMarkdown("[0:03] Bonjour.\n", {
        chunks: [{ chunk_index: 0, content: "[0:03] Bonjour.", start_seconds: 3 }],
        videoUrl: "https://www.youtube.com/watch?v=nurQ-jxwM7s",
    });

    assert.doesNotMatch(html, /\[0:03\]/);
    assert.match(html, />0:03<\/a> Bonjour\./);
});

test("renders a plain timecode badge when the source is not YouTube", () => {
    const html = renderMarkdown("Bonjour.\n", {
        chunks: [{ chunk_index: 0, content: "Bonjour.", start_seconds: 3 }],
        videoUrl: "https://example.test/video",
    });

    assert.match(html, /<span class="timecode">0:03<\/span> Bonjour\./);
});

test("rewrites image sources through the resolver", () => {
    const html = renderMarkdown("![Photo](photo.png)\n\n![Externe](https://example.com/a.png)", {
        resolveImage: (source) => (source === "photo.png" ? "/media/fr/about/photo.png" : null),
    });

    assert.match(html, /<img src="\/media\/fr\/about\/photo\.png" alt="Photo">/);
    assert.match(html, /<img src="https:\/\/example\.com\/a\.png" alt="Externe">/);
});

test("leaves image sources unchanged without a resolver", () => {
    const html = renderMarkdown("![Photo](photo.png)");

    assert.match(html, /<img src="photo\.png" alt="Photo">/);
});

test("marks an image-only paragraph for the slide layout", () => {
    const html = renderMarkdown("![Photo](photo.png)", { anchors: false, slideImages: true });

    assert.match(html, /<p class="slide-media"><img src="photo\.png" alt="Photo"><\/p>/);
});

test("keeps the page image markup without the slide option", () => {
    const html = renderMarkdown("![Photo](photo.png)");

    assert.equal(html, '<p><img src="photo.png" alt="Photo"></p>\n');
});

test("does not mark a mixed paragraph for the slide layout", () => {
    const html = renderMarkdown("Texte ![Photo](photo.png)", { anchors: false, slideImages: true });

    assert.doesNotMatch(html, /slide-media/);
    assert.match(html, /<p>Texte <img src="photo\.png" alt="Photo"><\/p>/);
});

test("marks several images in one paragraph for the slide layout", () => {
    const html = renderMarkdown("![A](a.png)\n![B](b.png)", { anchors: false, slideImages: true });

    assert.match(html, /<p class="slide-media">/);
    assert.match(html, /<img src="a\.png" alt="A">/);
    assert.match(html, /<img src="b\.png" alt="B">/);
});

test("applies the slide image options and removes their text", () => {
    const html = renderMarkdown("![A](a.png){frame} ![B](b.png){stretch}", {
        anchors: false,
        slideImages: true,
    });

    assert.match(html, /class="slide-image-frame"/);
    assert.match(html, /class="slide-image-stretch"/);
    assert.doesNotMatch(html, /\{(frame|stretch)\}/);
});

test("marks a full-slide image with cover or contain", () => {
    const cover = renderMarkdown("![Photo](photo.png){cover}", { anchors: false, slideImages: true });
    const contain = renderMarkdown("![Photo](photo.png){contain}", { anchors: false, slideImages: true });

    assert.match(cover, /<p class="slide-media slide-media-cover">/);
    assert.match(contain, /<p class="slide-media slide-media-contain">/);
});

test("keeps an unknown slide image option as visible text", () => {
    const html = renderMarkdown("![Photo](photo.png){bogus}", { anchors: false, slideImages: true });

    assert.match(html, /<p><img src="photo\.png" alt="Photo">\{bogus\}<\/p>/);
    assert.doesNotMatch(html, /slide-media|slide-image/);
});

test("leaves a content slide at the top of the frame", () => {
    const slide = renderSlide("## Title\n\nText.", { anchors: false, slideImages: true });

    assert.equal(slide.centered, false);
    assert.match(slide.html, /<h2>Title<\/h2>/);
    assert.match(slide.html, /<p>Text\.<\/p>/);
});

test("centers a slide that holds only a heading", () => {
    const slide = renderSlide("## Section title", { anchors: false, slideImages: true });

    assert.equal(slide.centered, true);
    assert.match(slide.html, /<h2>Section title<\/h2>/);
});

test("centers a slide marked with the center directive and hides the directive", () => {
    const slide = renderSlide("{center}\n\n## Title\n\nText.", { anchors: false, slideImages: true });

    assert.equal(slide.centered, true);
    assert.match(slide.html, /^<h2>Title<\/h2>/);
    assert.doesNotMatch(slide.html, /\{center\}/);
});

test("keeps an unknown slide directive as visible text", () => {
    const slide = renderSlide("{bogus}\n\nText.", { anchors: false, slideImages: true });

    assert.equal(slide.centered, false);
    assert.match(slide.html, /\{bogus\}/);
});

test("only reads the center directive from the first block", () => {
    const slide = renderSlide("Text.\n\n{center}", { anchors: false, slideImages: true });

    assert.equal(slide.centered, false);
    assert.match(slide.html, /\{center\}/);
});

test("marks an opening blockquote and its attribution for the shared style", () => {
    const html = renderMarkdown("> Il y a une nuit dans la nuit.\n>\n> — Joë BOUSQUET\n");

    assert.match(html, /<blockquote class="quote exergue">/);
    assert.match(html, /<p class="quote-source">— Joë BOUSQUET<\/p>/);
});

test("marks a blockquote after body text as a citation", () => {
    const html = renderMarkdown("Un paragraphe.\n\n> Une citation.\n>\n> — Auteur\n");

    assert.match(html, /<blockquote class="quote">/);
    assert.match(html, /<p class="quote-source">— Auteur<\/p>/);
});

test("keeps the opening exergue after a dedication paragraph", () => {
    const html = renderMarkdown("# Titre\n\n_Pour quelqu'un_\n\n> Une exergue.\n\nTexte.");

    assert.match(html, /<blockquote class="quote exergue">/);
});

test("leaves a blockquote without a dash attribution unmarked as source", () => {
    const html = renderMarkdown("> Une citation sans auteur.\n");

    assert.match(html, /<blockquote class="quote exergue">/);
    assert.doesNotMatch(html, /quote-source/);
});

test("renders a callout alert with its title and content", () => {
    const html = renderMarkdown("> [!ENCADRÉ]\n>\n> En 1977, un économiste.\n");

    assert.match(html, /<aside class="callout callout-encadre" data-callout="encadre">/);
    assert.match(html, /<p class="callout-title">Encadré<\/p>/);
    assert.match(html, /<p>En 1977, un économiste\.<\/p>/);
    assert.doesNotMatch(html, /blockquote/);
});

test("reads a callout title on the marker line and keeps the body paragraph", () => {
    const html = renderMarkdown("> [!NOTE] Précision\n> Le texte du callout.\n");

    assert.match(html, /<aside class="callout callout-note" data-callout="note">/);
    assert.match(html, /<p class="callout-title">Précision<\/p>/);
    assert.match(html, /<p>Le texte du callout\.<\/p>/);
});

test("keeps an unknown alert marker as a blockquote", () => {
    const html = renderMarkdown("> [!BOGUS]\n> Texte.\n");

    assert.match(html, /<blockquote class="quote exergue">/);
    assert.match(html, /\[!BOGUS\]/);
});

test("does not count a callout as a quotation or as an exergue", () => {
    const html = renderMarkdown("> [!NOTE]\n> Un encadré.\n\n> Une citation.\n");

    assert.match(html, /<aside class="callout callout-note"/);
    assert.match(html, /<blockquote class="quote">/);
    assert.doesNotMatch(html, /exergue/);
    assert.doesNotMatch(html, /quote-source/);
});

test("anchors a callout chunk on its container", () => {
    const html = renderMarkdown("> [!ENCADRÉ]\n>\n> En 1977, un économiste.\n", {
        chunks: [{ chunk_index: 4, content: "> [!ENCADRÉ]\n>\n> En 1977, un économiste." }],
    });

    assert.match(html, /<aside class="callout callout-encadre" data-callout="encadre" id="chunk-4"/);
    assert.match(html, /data-chunk-start="4"/);
    assert.match(html, /href="#chunk-4"/);
});

test("marks a callout title that a model deduced", () => {
    const html = renderMarkdown("> [!ENCADRÉ|déduit] The Problem\n>\n> Texte.\n\n> [!ENCADRÉ|déduit]\n>\n> Seul.\n");

    assert.match(html, /<p class="callout-title" data-deduced-title>The Problem<\/p>/);
    assert.match(html, /<p class="callout-title">Encadré<\/p>/);
});
