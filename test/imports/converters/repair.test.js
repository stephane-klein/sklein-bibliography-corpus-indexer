// Tests of the rules that read several pages. No PDF and no model call.

import assert from "node:assert/strict";
import { test } from "node:test";

import { matchNotes } from "../../../src/lib/server/imports/converters/pdf/note-matching.js";
import { assemble, excludes, includes, page } from "./helpers.js";

const BODY = [
    ["La première ligne du texte touche la marge de gauche et celle de droite,", 50],
    ["la deuxième ligne du texte touche la marge de gauche et celle de droite,", 50],
    ["la troisième ligne du texte touche la marge de gauche et celle de droite.", 50],
];
const QUOTE = [
    ["Une citation commence plus loin que la marge du texte,", 90],
    ["et sa deuxième ligne commence exactement au même endroit.", 90],
];
const joined = (items) => items.map(([text]) => text).join(" ");
const BODY_TEXT = joined(BODY);
const QUOTE_TEXT = joined(QUOTE);

// Returns printed lines, from the top of a page to its bottom. An item holds a text and
// its left edge, then sometimes its size.
const lines = (...items) =>
    items.map(([text, left, height = 10], index) => ({ text, left, right: 400, top: 700 - 20 * index, height }));

const repairs = (report) => report.repaired_notes.map((item) => [item.page, item.repair]);
const labels = (items) => items.map(([page, label]) => ({ page, label }));
const match = (calls, texts, names = {}) =>
    Object.fromEntries(matchNotes(calls, texts, { section: new Set([90]), ...names }));

// Assembles one page: a body text, then the given blocks and lines.
const assembleText = (markdown, ...items) =>
    assemble([page(1, `${BODY_TEXT}\n\n${markdown}`)], { bookLines: { 1: lines(...BODY, ...items) } })[0];

test("paragraph below a note", () => {
    const [markdown, report] = assemble([
        page(1, "Un appel[^1] et un autre[^2]."),
        page(2, "[^1]: Voir :\n\nUn livre.\n\n[^2]: Fin.", "notes"),
    ]);
    includes(markdown, "[^1]: Voir :\n\n    Un livre.\n\n[^2]: Fin.");
    assert.deepEqual(repairs(report), [[2, "paragraphs of a note"]]);
});

test("paragraph below a notes heading", () => {
    const [markdown, report] = assemble([
        page(1, "Un appel[^1]."),
        page(2, "[^1]: Une note.\n\n# Sources\n\nUn texte.", "notes"),
    ]);
    includes(markdown, "Un texte.\n\n[^1]: Une note.");
    assert.deepEqual(repairs(report), []);
});

test("note continues on a notes page", () => {
    const first = "Un appel[^1] et un autre[^2].\n\n[^1]: La note commence ici et";
    const [markdown] = assemble([page(1, first), page(2, "elle finit là.\n\n[^2]: Fin.", "notes")], {
        bookLines: {
            1: lines(["Un appel1 et un autre2.", 50, 10], ["1. La note commence ici et", 50, 7]),
            2: lines(["elle finit là.", 50, 7], ["2. Fin.", 50, 7]),
        },
    });
    includes(markdown, "[^1]: La note commence ici et elle finit là.");
});

test("body text on a notes page", () => {
    const first = "Un appel[^1], un autre[^2] et\n\n[^1]: Une note entière.";
    const [markdown] = assemble([page(1, first), page(2, "la phrase finit là.\n\n[^2]: Fin.", "notes")], {
        bookLines: {
            1: lines(["Un appel1, un autre2 et", 50, 10], ["1. Une note entière.", 50, 7]),
            2: lines(["la phrase finit là.", 50, 10], ["2. Fin.", 50, 7]),
        },
    });
    includes(markdown, "un autre[^2] et la phrase finit là.");
});

test("list before notes", () => {
    const [markdown, report] = assemble([
        page(1, "Un[^1], deux[^2] et trois[^3]."),
        page(2, "La fin du chapitre.\n\n1. Note A.\n2. Note B."),
        page(3, "3. Note C.", "notes"),
    ]);
    includes(markdown, "[^1]: Note A.\n\n[^2]: Note B.\n\n[^3]: Note C.");
    assert.deepEqual(repairs(report), [[2, "list before notes"]]);
});

test("real list before notes", () => {
    const [markdown] = assemble([
        page(1, "Un appel[^1].\n\n1. Un point.\n2. Un autre point."),
        page(2, "1. Une note.", "notes"),
    ]);
    includes(markdown, "1. Un point.\n2. Un autre point.");
});

test("last page of notes read as text", () => {
    const [markdown, report] = assemble([
        page(1, "Un[^1], deux[^2] et trois[^3]."),
        page(2, "[^1]: La note", "notes"),
        page(3, "continue ici.\n\n2. Note B.\n\n3. Note C."),
    ]);
    includes(markdown, "[^1]: La note continue ici.\n\n[^2]: Note B.\n\n[^3]: Note C.");
    assert.deepEqual(repairs(report)[0], [3, "last page of notes"]);

    const [written] = assemble([
        page(1, "Un[^1] et deux[^2]."),
        page(2, "[^1]: La note", "notes"),
        page(3, "continue ici.\n\n[^2]: Note B."),
    ]);
    includes(written, "[^1]: La note continue ici.\n\n[^2]: Note B.");
});

test("text after a page of notes", () => {
    const start = [page(1, "Un appel[^1]."), page(2, "[^1]: Une note.", "notes")];

    for (const text of [
        "Un texte.\n\n1. Un point.\n\n2. Un autre.",
        "## Titre\n\n2. Un point.",
        "Un texte.\n\n2. Un point.\n\nLa suite.",
        "Un appel[^2].\n\n[^2]: Une note.",
    ]) {
        const [, report] = assemble([...start, page(3, text)]);
        assert.ok(!repairs(report).some(([, repair]) => repair === "last page of notes"), text);
    }
});

test("page between notes", () => {
    const [markdown] = assemble([
        page(1, "Un appel[^1] et un autre[^2]."),
        page(2, "[^1]: La note commence", "notes"),
        page(3, "et elle remplit une page."),
        page(4, "[^2]: Fin.", "notes"),
    ]);
    includes(markdown, "[^1]: La note commence et elle remplit une page.");
});

test("printed label", () => {
    const [markdown] = assemble([
        page(1, "Un appel[^1] et un autre[^2]."),
        page(2, "[^previous]: 1. Une note.\n\n[^2]: Fin.", "notes"),
    ]);
    includes(markdown, "[^1]: Une note.\n\n[^2]: Fin.");
});

test("repeated label", () => {
    const [markdown] = assemble([
        page(1, "Un appel[^8] et un autre[^9]."),
        page(2, "[^8]: La note commence", "notes"),
        page(3, "[^8]: et elle finit là.\n\n[^9]: Fin.", "notes"),
    ]);
    includes(markdown, "[^1]: La note commence et elle finit là.");
});

test("shifted label with an invented call", () => {
    const pages = [
        page(1, "Un appel[^18] et un autre[^19]."),
        page(2, "[^18]: La note commence et", "notes"),
        page(3, "elle finit là.[^18]\n\n[^18]: 19. Fin.", "notes"),
    ];
    const [markdown, report] = assemble(pages, {
        rawPages: ["Un appel18 et un autre19.", "18. La note commence et", "elle finit là.\n19. Fin."],
    });
    includes(markdown, "[^1]: La note commence et elle finit là.\n\n[^2]: Fin.");
    assert.deepEqual(report.orphan_notes, []);
    assert.ok(repairs(report).some(([number, repair]) => number === 3 && repair === "shifted label"));
});

test("same number with its own call", () => {
    const [markdown] = assemble([
        page(1, "Un appel[^1].\n\n[^1]: Note A.", "notes"),
        page(2, "Un autre appel[^1].\n\n[^1]: Note B.", "notes"),
    ]);
    includes(markdown, "[^1]: Note A.\n\n[^2]: Note B.");
});

test("invented note", () => {
    const pages = [page(1, `${BODY_TEXT} Un appel[^1].\n\n[^1]: Voir plus loin.`)];
    const rawPages = [`${BODY_TEXT} Un appel1.`];
    const [markdown, report] = assemble(pages, { rawPages: rawPages });
    excludes(markdown, "Voir plus loin");
    assert.deepEqual(repairs(report), [[1, "invented note"]]);
    const [scan] = assemble(pages, { rawPages: rawPages, scanned: true });
    includes(scan, "[^1]: Voir plus loin.");
});

test("page without text layer", () => {
    const pages = [page(1, `${BODY_TEXT} Un appel[^1].\n\n[^1]: Voir plus loin.`)];
    const [markdown] = assemble(pages, { rawPages: ["12"] });
    includes(markdown, "[^1]: Voir plus loin.");
});

test("wrong digit", () => {
    const calls = labels([
        [10, "40"],
        [11, "41"],
        [12, "42"],
    ]);
    const texts = labels([
        [90, "40"],
        [90, "47"],
        [90, "42"],
    ]);
    assert.deepEqual(match(calls, texts), { 0: 0, 1: 1, 2: 2 });
});

test("lost digit", () => {
    const calls = labels([
        [10, "30"],
        [11, "3"],
        [12, "32"],
    ]);
    const texts = labels([
        [90, "30"],
        [90, "31"],
        [90, "32"],
    ]);
    assert.deepEqual(match(calls, texts), { 0: 0, 1: 1, 2: 2 });
});

test("missing call", () => {
    const calls = labels([
        [10, "5"],
        [12, "7"],
    ]);
    const texts = labels([
        [90, "5"],
        [90, "6"],
        [90, "7"],
    ]);
    assert.deepEqual(match(calls, texts), { 0: 0, 1: 2 });
});

test("rare name", () => {
    const calls = labels([[10, "12"]]);
    const texts = labels([[90, "29"]]);
    assert.deepEqual(match(calls, texts), {});
    const names = {
        pageTexts: new Map([
            [10, "Une étude de Milgram."],
            [11, "Une autre page."],
        ]),
        noteTexts: ["MILGRAM, Stanley, 1967."],
    };
    assert.deepEqual(match(calls, texts, names), { 0: 0 });
});

test("book title", () => {
    const [markdown, report] = assemble(
        [
            page(3, "Une phrase commence ici et"),
            page(4, "# LE LIVRE\n\nelle finit là."),
            page(5, "Un texte."),
            page(6, "Un autre texte."),
        ],
        {
            bookLines: {
                4: lines(["4 LE LIVRE", 50], ["elle finit là.", 50]),
                6: lines(["6 LE LIVRE", 50], ["Un autre texte.", 50]),
            },
            title: "Le livre",
        },
    );
    includes(markdown, "Une phrase commence ici et elle finit là.");
    assert.deepEqual(report.removed_running_titles, [{ page: 4, text: "LE LIVRE" }]);
});

test("first heading stays", () => {
    const [markdown] = assemble(
        [page(3, "# La crise\n\nUn texte."), page(5, "# La crise\n\nUn autre texte."), page(7, "Un dernier texte.")],
        {
            bookLines: {
                3: lines(["La crise", 50], ["Un texte.", 50]),
                5: lines(["La crise 5", 50], ["Un autre texte.", 50]),
                7: lines(["La crise 7", 50], ["Un dernier texte.", 50]),
            },
        },
    );
    assert.deepEqual(markdown.split("La crise").length - 1, 1);
    includes(markdown, "# La crise\n\nUn texte.");
});

test("numbered headings stay", () => {
    const [markdown] = assemble([page(3, "# Partie I\n\nUn texte."), page(5, "# Partie II\n\nUn autre texte.")], {
        bookLines: {
            3: lines(["Partie I", 50], ["Un texte.", 50]),
            5: lines(["Partie II", 50], ["Un autre texte.", 50]),
        },
    });
    includes(markdown, "# Partie II");
});

test("set in paragraph", () => {
    includes(assembleText(QUOTE_TEXT, ...QUOTE), `> ${QUOTE_TEXT}`);
});

test("first line indent", () => {
    const [first, second] = QUOTE;
    const markdown = assembleText(QUOTE_TEXT, [first[0], 62], [second[0], 50]);
    excludes(markdown, ">");
});

test("centred text", () => {
    const text = "Un texte centré sur la page, avec trois lignes, est un titre.";
    const parts = ["Un texte centré sur la page,", "avec trois lignes,", "est un titre."];
    const items = [120, 160, 190].map((left, index) => [parts[index], left]);
    excludes(assembleText(text, ...items), ">");
});

test("single line", () => {
    excludes(assembleText("Une ligne seule.", ["Une ligne seule.", 90]), ">");
});

test("single line after a quotation", () => {
    const text = "Une dernière ligne.";
    const markdown = assembleText(`${QUOTE_TEXT}\n\n${text}`, ...QUOTE, [text, 112]);
    includes(markdown, `> ${QUOTE_TEXT}\n>\n> ${text}`);
});

test("signature after a quotation", () => {
    const text = "Karl Marx";
    const markdown = assembleText(`${QUOTE_TEXT}\n\n${text}`, ...QUOTE, [text, 300]);
    includes(markdown, `> ${QUOTE_TEXT}\n>\n> -- Karl Marx`);
});

test("end of a list item", () => {
    const first = "Le premier point";
    const second = "continue sur la page d’après, sans retrait.";
    const [markdown] = assemble([page(1, `${BODY_TEXT}\n\n1. ${first}`), page(2, `${second}\n\n${BODY_TEXT}`)], {
        bookLines: {
            1: lines(...BODY, [`1. ${first}`, 90]),
            2: lines(["continue sur la page", 90], ["d’après, sans retrait.", 90], ...BODY),
        },
    });
    includes(markdown, `1. ${first} ${second}`);
});

test("title and source before a quotation", () => {
    const title = "Un titre de journal";
    const source = "Le Journal, 26 février 2016";
    const markdown = assembleText(`${title}\n\n${source}\n\n${QUOTE_TEXT}`, [title, 110], [source, 280], ...QUOTE);
    includes(markdown, `> ${title}\n>\n> ${source}\n>\n> ${QUOTE_TEXT}`);
});
