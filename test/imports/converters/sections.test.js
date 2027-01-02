// Tests of the split into sections. No PDF and no model call.

import assert from "node:assert/strict";
import { test } from "node:test";

import { Counter } from "../../../src/lib/server/imports/converters/lib/counter.js";
import { ConversionError } from "../../../src/lib/server/imports/converters/lib/errors.js";
import { compareWordCounts } from "../../../src/lib/server/imports/converters/lib/word-check.js";
import { splitBook } from "../../../src/lib/server/imports/converters/pdf/sections.js";
import { includes } from "./helpers.js";

const split = (body, options) => splitBook(body, { title: "Un livre", ...options });
const titlesOf = (sections) => sections.map(({ title, parent }) => (parent ? `${parent} > ${title}` : title));

test("notes start at one in each section", () => {
    const { sections } = split(
        "## Un\n\nTexte[^1].\n\n## Deux\n\nTexte[^2] et suite[^3].\n\n[^1]: A.\n\n[^2]: B.\n\n    Suite de B.\n\n[^3]: C.",
    );

    assert.equal(sections[0].markdown, "# Un\n\nTexte[^1].\n\n[^1]: A.");
    assert.equal(sections[1].markdown, "# Deux\n\nTexte[^1] et suite[^2].\n\n[^1]: B.\n\n    Suite de B.\n\n[^2]: C.");
    assert.deepEqual(sections[1].notes, { 1: "2", 2: "3" });
});

test("note called in a heading", () => {
    const { sections } = split("## Un\n\nA.\n\n## Deux[^1]\n\nB.\n\n[^1]: Note.");

    assert.equal(sections[1].title, "Deux");
    assert.equal(sections[1].markdown, "# Deux[^1]\n\nB.\n\n[^1]: Note.");
});

test("text before the first heading", () => {
    const { sections } = split("Un texte.\n\n## Un\n\nA.");

    assert.deepEqual(titlesOf(sections), ["Un livre", "Un"]);
    assert.equal(sections[0].markdown, "# Un livre\n\nUn texte.");
});

test("long section", () => {
    const { sections } = split("## Un\n\nTexte long du début.\n\n### A\n\nTexte.\n\n#### B\n\nFin.", { maxWords: 5 });

    assert.deepEqual(titlesOf(sections), ["Un", "Un > A"]);
    assert.equal(sections[1].markdown, "# A\n\nTexte.\n\n## B\n\nFin.");
});

test("heading without text joins the next one", () => {
    const { sections } = split("## Partie\n\n## Un\n\nTexte.");

    assert.deepEqual(titlesOf(sections), ["Partie - Un"]);
    assert.equal(sections[0].markdown, "# Partie - Un\n\nTexte.");
});

test("title of a long chapter stays above its parts", () => {
    const { sections } = split("## Partie II : Les blocs\n\n### A\n\nUn texte.\n\n### B\n\nUn autre texte.", {
        maxWords: 5,
    });

    assert.deepEqual(titlesOf(sections), [
        "Partie II : Les blocs",
        "Partie II : Les blocs > A",
        "Partie II : Les blocs > B",
    ]);
});

test("number of a long chapter takes the title of its first part", () => {
    const { sections } = split("## Deux\n\n### Les oiseaux\n\nUn texte.\n\n### 1. Le nid\n\nUn autre texte.", {
        maxWords: 5,
    });

    assert.deepEqual(titlesOf(sections), ["Deux - Les oiseaux", "Deux - Les oiseaux > 1. Le nid"]);
});

test("notes without call", () => {
    const headings = [
        { page: 1, text: "Un" },
        { page: 5, text: "Deux" },
    ];
    const body = "## Un\n\nTexte[^1].\n\n## Deux\n\nB.\n\n[^1]: A.\n\n";
    const near = split(`${body}[^p6-1]: Bas de page.`, { headings });
    const far = split(`${body}[^p90-37]: Fin.`, {
        headings,
        notePairs: [{ call_page: 2, note_page: 90, note_label: "36" }],
    });

    includes(near.sections[1].markdown, "[^p6-1]: Bas de page.");
    includes(far.sections[0].markdown, "[^p90-37]: Fin.");
    assert.deepEqual(
        near.sections.map((section) => section.page),
        [1, 5],
    );
});

test("note without call and without page", () => {
    const { sections, report } = split(
        "## Un\n\nTexte[^1].\n\n## Deux\n\nB.\n\n[^1]: A.\n\n[^3]: Sans appel.\n\n[^abc]: Sans page.",
    );

    includes(sections[0].markdown, "[^3]: Sans appel.");
    includes(sections[0].markdown, "[^abc]: Sans page.");
    assert.ok(report.note_problems.includes("Note 3 has no call and no page"));
    assert.ok(report.note_problems.includes("Note abc has no call and no page"));
});

test("distant reference", () => {
    const { sections, report } = split(
        "## Un\n\nTexte[^1].\n\n## Deux\n\nTexte[^2].\n\n[^1]: J. Schumpeter, *Histoire*, 1954.\n\n[^2]: J. Schumpeter, *op. cit.*, p. 4.",
    );
    const [item] = report.distant_references;

    includes(sections[1].markdown, "[^1]: J. Schumpeter, *op. cit.*, p. 4.");
    assert.deepEqual([item.section, item.note], [2, "1"]);
    assert.equal(item.probable_reference, "J. Schumpeter, *Histoire*, 1954.");
});

test("missing note", () => {
    const { sections, report } = split("## Un\n\nTexte[^1].");

    includes(sections[0].markdown, "Texte<sup>1</sup>.");
    assert.deepEqual(report.note_problems, ["Note 1 is missing"]);
});

test("note called twice", () => {
    const { sections, report } = split("## Un\n\nTexte[^1] et suite[^1].\n\n[^1]: Note.");

    includes(sections[0].markdown, "Texte[^1] et suite<sup>1</sup>.");
    assert.deepEqual(report.note_problems, ["Note 1 is called twice"]);
});

test("a small difference of words is reported, a large one stops the conversion", () => {
    const book = new Counter(Array.from({ length: 200 }, (_, index) => `w${index}`));
    const without = (count) => new Counter([...book.keys()].slice(count));

    assert.deepEqual(compareWordCounts(book, book, "Step"), {});
    assert.deepEqual(compareWordCounts(book, without(1), "Step"), { missing: { w0: 1 }, added: {} });
    assert.throws(() => compareWordCounts(book, without(3), "Step"), ConversionError);
});
