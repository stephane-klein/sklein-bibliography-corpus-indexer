// Tests of the page assembly. No PDF and no model call.

import assert from "node:assert/strict";
import { test } from "node:test";

import { styleDollars } from "../../../src/lib/server/imports/converters/pdf/assembly.js";
import { splitBlocks } from "../../../src/lib/server/imports/converters/pdf/blocks.js";
import { markdownToText, words } from "../../../src/lib/server/imports/converters/pdf/page-text.js";
import { assemble, excludes, includes, page } from "./helpers.js";

const line = (text, { left = 45, right = 100, top = 100, height = 10 }) => ({ text, left, right, top, height });

test("citation without blank line", () => {
    const [markdown] = assemble([page(1, "> « A. »\n> « B. »")]);
    includes(markdown, "> « A. »\n>\n> « B. »");
});

test("notes without blank line", () => {
    const blocks = splitBlocks("[^1]: A.\n[^2]: B.");
    const notes = blocks.filter((block) => block.kind === "note");
    assert.deepEqual(notes.length, 2);
});

test("paragraph on two lines", () => {
    const lines = {
        1: [
            line("La première ligne remplit toute la largeur de la page.", { left: 10, right: 100, top: 100 }),
            line("Seconde ligne suit sans retrait.", { left: 10, right: 70, top: 80 }),
        ],
    };
    const [markdown] = assemble(
        [page(1, "La première ligne remplit toute la largeur de la page.\nSeconde ligne suit sans retrait.")],
        { bookLines: lines },
    );
    includes(markdown, "La première ligne remplit toute la largeur de la page. Seconde ligne suit sans retrait.");
});

test("cut word", () => {
    const blocks = splitBlocks("popula-\nrisé cette idée.");
    assert.deepEqual(blocks.length, 1);
    assert.deepEqual(blocks[0].text, "popularisé cette idée.");
});

test("hyphen word", () => {
    const [markdown] = assemble([page(1, "Tien-\nTsin est une ville.")], { rawPages: ["Tien-Tsin"] });
    includes(markdown, "Tien-Tsin");
});

test("cut italic", () => {
    const blocks = splitBlocks("*phrase en ita-*\n*lique* suite");
    assert.deepEqual(blocks[0].text, "*phrase en italique* suite");
});

test("full line", () => {
    const lines = {
        1: [
            line("La dernière ligne touche la marge.", { left: 10, right: 100, top: 100 }),
            line("La ligne suivante ne prend pas de retrait.", { left: 10, right: 70, top: 80 }),
        ],
    };
    const [markdown] = assemble(
        [page(1, "La dernière ligne touche la marge.\nLa ligne suivante ne prend pas de retrait.")],
        { bookLines: lines },
    );
    excludes(markdown, "\n\nLa ligne suivante");
});

test("indent", () => {
    const lines = {
        1: [
            line("La dernière ligne touche la marge.", { left: 10, right: 100, top: 100 }),
            line("La ligne suivante prend un retrait.", { left: 22, right: 70, top: 80 }),
        ],
    };
    const [markdown] = assemble([page(1, "La dernière ligne touche la marge.\nLa ligne suivante prend un retrait.")], {
        bookLines: lines,
    });
    includes(markdown, "La dernière ligne touche la marge.\n\nLa ligne suivante prend un retrait.");
});

test("long quotation", () => {
    const lines = {
        1: [line("Texte de la citation longue.", { left: 96, right: 300 })],
        2: [
            line("Suite de la citation longue.", { left: 96, right: 300 }),
            line("Dernier paragraphe cité.", { left: 96, right: 300 }),
        ],
    };
    const [markdown] = assemble(
        [
            page(1, "> Texte de la citation longue."),
            page(2, "Suite de la citation longue.\n\nDernier paragraphe cité."),
        ],
        { bookLines: lines, margins: [45, 45] },
    );
    const body = markdown.trim().split("\n\n[^")[0];
    for (const row of body.trimEnd().split("\n")) {
        if (row === ">") continue;
        assert.ok(row.startsWith("> ") || row.startsWith(">"));
    }
});

test("single line after quotation", () => {
    const lines = {
        1: [line("Texte de la citation longue.", { left: 96, right: 300 })],
        2: [line("Ligne seule.", { left: 70, right: 300 })],
    };
    const [markdown] = assemble([page(1, "> Texte de la citation longue."), page(2, "Ligne seule.")], {
        bookLines: lines,
        margins: [45, 45],
    });
    excludes(markdown, "> Ligne seule");
    includes(markdown, "Ligne seule.");
});

test("signature", () => {
    const lines = {
        1: [
            line("Texte de la citation.", { left: 50, right: 300, top: 120 }),
            line("JOSEPH A. SCHUMPETER,", { left: 100, right: 250, top: 100 }),
            line("*Histoire*", { left: 100, right: 250, top: 80 }),
        ],
    };
    const [markdown] = assemble([page(1, "> Texte de la citation.\n>\n> JOSEPH A. SCHUMPETER,\n> *Histoire*")], {
        bookLines: lines,
    });
    includes(markdown, "> -- Joseph A. Schumpeter, *Histoire*");
});

test("neighbour quotations", () => {
    const [markdown] = assemble([page(1, "> Première citation.\n\n> Seconde citation.")]);
    includes(markdown, "> Première citation.\n>\n> Seconde citation.");
});

test("callout", () => {
    const [markdown] = assemble([page(1, "> [!NOTE]\n> Premier.\n>\n> Deuxième.")]);
    assert.ok(markdown.startsWith("> [!NOTE]\n> Premier."));
    includes(markdown, ">\n> Deuxième.");
});

test("cut callout", () => {
    const lines = {
        1: [line("Premier paragraphe de l'encadré.", { left: 96, right: 300 })],
        2: [line("Suite du paragraphe.", { left: 96, right: 300 })],
    };
    const [markdown] = assemble(
        [page(1, "> [!NOTE]\n> Premier paragraphe de l'encadré."), page(2, "> Suite du paragraphe.")],
        { bookLines: lines, margins: [45, 45] },
    );
    includes(markdown, "> [!NOTE]\n> Premier paragraphe de l'encadré.\n>\n> Suite du paragraphe.");
});

test("callout and quotation", () => {
    const [markdown] = assemble([page(1, "> [!NOTE]\n> Encadré.\n\n> Citation ordinaire.")]);
    includes(markdown, "> [!NOTE]\n> Encadré.\n\n> Citation ordinaire.");
});

test("table without header", () => {
    const rows = ["| A | B | C |", "| D | E | F |", "| G | H | I |", "| J | K | L |", "| M | N | O |", "| P | Q | R |"];
    const [markdown] = assemble([page(1, rows.join("\n"))]);
    const tableLines = markdown
        .trimEnd()
        .split("\n")
        .filter((row) => row.startsWith("|"));
    assert.ok(/^[| ]*$/u.test(tableLines[0]));
    assert.ok(tableLines[1].startsWith("|---|"));
    assert.deepEqual(tableLines.length, 8);
    for (const row of rows) {
        includes(markdown, row);
    }
});

test("callout words", () => {
    const text = markdownToText("> [!NOTE]\n> **Titre**");
    excludes(words(text), "note");
    includes(words(text), "titre");
});

test("capital heading", () => {
    const [markdown] = assemble([page(1, "## LE CONTRÔLE DE L’ARGENT")]);
    includes(markdown, "## Le contrôle de l’argent");
});

test("italic heading", () => {
    const [markdown] = assemble([page(1, "## *Le partage du surplus*")]);
    includes(markdown, "## Le partage du surplus");
});

test("separator", () => {
    for (const symbol of ["*", "* * *", "\\*"]) {
        const [markdown] = assemble([page(1, `Avant.\n\n${symbol}\n\nAprès.`)]);
        includes(markdown, "Avant.\n\n---\n\nAprès.");
    }
});

test("ordinals", () => {
    const [markdown] = assemble([page(1, "XVIIIᵉ siècle, 1<sup>er</sup> et mot<sup>14</sup>.")]);
    includes(markdown, "XVIIIe siècle");
    includes(markdown, "1er");
    includes(markdown, "<sup>14</sup>");
});

test("ordinal written as a note call", () => {
    const [markdown, report] = assemble([page(1, "Au milieu du XX[^e] siècle.")]);
    includes(markdown, "XXe siècle");
    assert.deepEqual(report.unmatched_calls, []);
    assert.equal(report.words.missing, undefined);

    const [noted] = assemble([page(1, "Le point 5[^e] du texte.\n\n[^e]: Une note.")]);
    includes(noted, "point 5[^1] du texte");
});

test("call inside a note", () => {
    const [markdown] = assemble([page(1, "Un appel[^1] et un autre[^2].\n\n[^1]: Voir la suite[^2].\n\n[^2]: Fin.")]);
    includes(markdown, "[^1]: Voir la suite<sup>2</sup>.");
});

test("two notes without call and with the same number", () => {
    const [markdown] = assemble([page(9, "Texte.\n\n[^3]: Une note.\n\n[^3]: Une autre note.")]);
    includes(markdown, "[^p9-3]: Une note.");
    includes(markdown, "[^p9-3-2]: Une autre note.");
});

test("endnotes", () => {
    const [markdown] = assemble([
        page(1, "Chapitre un[^1] et deux[^2]."),
        page(2, "Chapitre deux[^1] et deux[^2]."),
        page(90, "[^1]: Premier.\n[^2]: Deuxieme.", { kind: "notes" }),
        page(91, "[^1]: Troisieme.\n[^2]: Quatrieme.", { kind: "notes" }),
    ]);
    includes(markdown, "[^1]: Premier.");
    includes(markdown, "[^2]: Deuxieme.");
    includes(markdown, "[^3]: Troisieme.");
    includes(markdown, "[^4]: Quatrieme.");
    includes(markdown, "Chapitre un[^1] et deux[^2].");
});

test("note continuation", () => {
    const [markdown] = assemble([
        page(1, "Texte[^1].\n\n[^1]: Début de la note"),
        page(2, "[^previous]: fin de la note."),
    ]);
    includes(markdown, "[^1]: Début de la note fin de la note.");
});

test("letters and numbers", () => {
    const [markdown] = assemble([page(1, "Appel[^a] et [^13].\n\n[^a]: Note a.\n[^13]: Note treize.")]);
    includes(markdown, "Appel[^1] et [^2].");
    includes(markdown, "[^1]: Note a.");
    includes(markdown, "[^2]: Note treize.");
});

test("superscript letter", () => {
    const [markdown] = assemble([page(1, "La linguistiqueᵃ et le XIXᵉ siècle.\n\n[^a]: A.")]);
    includes(markdown, "linguistique[^1]");
    includes(markdown, "XIXe siècle");
    includes(markdown, "[^1]: A.");
});

test("long note continuation", () => {
    const [markdown] = assemble([
        page(1, "Texte[^1].\n\n[^1]: Début"),
        page(2, "[^previous]: A.\n\n    Second paragraphe."),
    ]);
    includes(markdown, "[^1]: Début A.");
    includes(markdown, "    Second paragraphe.");
});

test("navigation link", () => {
    const [markdown] = assemble([page(1, "Texte.\n\nRetour à la table des matières\n\nAutre texte.")]);
    excludes(markdown, "Retour à la table des matières");
    includes(markdown, "Texte.");
    includes(markdown, "Autre texte.");
});

test("heading and number", () => {
    const [markdown] = assemble([page(1, "# II\n\n# LA LIBERTÉ ET LES PRIX")]);
    includes(markdown, "# II");
    includes(markdown, "# La liberté et les prix");
});

test("cut table", () => {
    const [markdown] = assemble([
        page(1, "| A | B | C |\n|---|---|---|\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |"),
        page(2, "| 7 | 8 | 9 |\n| 10 | 11 | 12 |"),
    ]);
    const tableLines = markdown
        .trimEnd()
        .split("\n")
        .filter((row) => row.startsWith("|"));
    assert.deepEqual(tableLines.length, 6);
    excludes(markdown, "|  |  |  |");
    for (const text of ["| 1 | 2 | 3 |", "| 4 | 5 | 6 |", "| 7 | 8 | 9 |", "| 10 | 11 | 12 |"]) {
        includes(markdown, text);
    }
});

test("dollars", () => {
    const markdown = styleDollars("5 $ et 10 $\n\n$x = 2$");
    includes(markdown, "5 \\$ et 10 \\$");
    includes(markdown, "$x = 2$");
});

test("blank page", () => {
    const [markdown] = assemble([
        page(1, "Début du paragraphe"),
        page(2, "", { kind: "blank" }),
        page(3, "fin du paragraphe."),
    ]);
    includes(markdown, "Début du paragraphe fin du paragraphe.");
    excludes(markdown, "\n\nfin du paragraphe.");
});

test("a full page image stands only once", () => {
    const pdfPage = {
        width: 100,
        height: 100,
        cropBox: [0, 0, 100, 100],
        objectBoxes: () => [],
        render: () => ({ width: 1, height: 1, channels: 3, data: Buffer.alloc(3) }),
    };
    const pdf = { withPage: (_, callback) => callback(pdfPage) };
    const [markdown, report] = assemble([page(1, "Avant.\n\n![](figure)\n![](figure)\n\nAprès.")], { pdf });

    assert.equal(markdown, "Avant.\n\n![](images/page-0001.png)\n\nAprès.\n");
    assert.deepEqual(report.full_page_figures, [1]);
});
