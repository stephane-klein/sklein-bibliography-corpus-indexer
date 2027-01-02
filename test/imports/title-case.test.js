import assert from "node:assert/strict";
import test from "node:test";

import {
    findTitleCases,
    hasCapitalWords,
    isSameTitle,
    mapMarkdownTitles,
} from "../../src/lib/server/imports/title-case.js";

test("finds the titles with words in capital letters", () => {
    const titles = [
        "JACQUES SAPIR : QUI A TUÉ LE PLAN ? (1/2)",
        "NIETZSCHE - L'art",
        "Une action peut-elle être PIRE ?",
        "CHAPITRE II",
        "FIN",
    ];

    assert.deepEqual(
        titles.filter((title) => hasCapitalWords(title)),
        titles,
    );
});

test("ignores normal titles, short acronyms and Roman numerals", () => {
    const titles = [
        "Chapitre XVIII - Le PIB",
        "Les XVIIIe et XIXe siècles",
        "L'IA et nous",
        "Qu'est-ce que l'art ?",
        "II",
        "",
    ];

    assert.deepEqual(
        titles.filter((title) => hasCapitalWords(title)),
        [],
    );
});

test("accepts new capital letters and accents only", () => {
    assert.equal(isSameTitle("L'ETAT ET LES OEUVRES", "L’État et les œuvres"), true);
    assert.equal(isSameTitle("QUI A TUÉ LE PLAN ?", "Qui a tué le plan"), false);
    assert.equal(isSameTitle("QUI A TUÉ LE PLAN ?", "Qui a détruit le plan ?"), false);
    assert.equal(isSameTitle("FIN", null), false);
});

test("keeps a title when the model changed its words, and caches the answer", async () => {
    const entries = new Map();
    const cache = { get: async (key) => entries.get(key), set: async (key, value) => void entries.set(key, value) };
    const answers = [{ data: { 1: "Simone Weil", 2: "Un autre titre" }, cost: 0.001 }];
    const llm = { provider: "test", model: "test", checkBudget() {}, askJson: async () => answers.shift() };
    const find = () => findTitleCases({ titles: ["SIMONE WEIL", "LA FIN"], documentTitle: "Livre", llm, cache });

    assert.deepEqual([...(await find())], [["SIMONE WEIL", "Simone Weil"]]);
    assert.deepEqual([...(await find())], [["SIMONE WEIL", "Simone Weil"]]);
});

test("changes the titles of a Markdown file and nothing else", () => {
    const text = [
        "---",
        "title: LA FIN",
        "original_published_date: 2026-12-13",
        "---",
        "",
        "# LA FIN",
        "",
        "LA FIN",
        "",
        "```sh",
        "# LA FIN",
        "```",
        "",
    ].join("\n");

    assert.equal(
        mapMarkdownTitles(text, () => "La fin : suite"),
        text.replace("title: LA FIN", "title: 'La fin : suite'").replace("\n# LA FIN", "\n# La fin : suite"),
    );
    assert.equal(
        mapMarkdownTitles(text, (title) => title),
        text,
    );
});
