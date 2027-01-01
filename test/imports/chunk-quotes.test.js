import assert from "node:assert/strict";
import test from "node:test";

import { chunkMarkdown } from "../../src/lib/server/imports/chunking.js";

test("marks opening and later quotations with their attribution", () => {
    const chunks = chunkMarkdown(
        [
            "# Titre",
            "",
            "_Pour quelqu'un_",
            "",
            "> Il y a une nuit dans la nuit.",
            ">",
            "> — Joë BOUSQUET",
            "",
            "Texte.",
            "",
            "> Une citation sans attribution.",
            "",
        ].join("\n"),
        "Titre",
    );

    assert.equal(chunks.length, 4);
    assert.equal(chunks[0].quote_kind, undefined);
    assert.equal(chunks[1].quote_kind, "exergue");
    assert.equal(chunks[1].quote_attribution, "Joë BOUSQUET");
    assert.equal(chunks[2].quote_kind, undefined);
    assert.equal(chunks[3].quote_kind, "citation");
    assert.equal("quote_attribution" in chunks[3], false);
});

test("cleans inline Markdown from the attribution", () => {
    const [chunk] = chunkMarkdown("> Une citation.\n>\n> — _Gilles [DELEUZE](x)_\n", "Titre");

    assert.equal(chunk.quote_attribution, "Gilles DELEUZE");
});

test("copies quotation metadata to every chunk of a long quotation", () => {
    const words = Array.from({ length: 1300 }, (_, index) => `mot${index}`).join(" ");
    const chunks = chunkMarkdown(`> ${words}\n>\n> — Auteur\n`, "Titre");

    assert.ok(chunks.length > 1);

    for (const chunk of chunks) {
        assert.equal(chunk.quote_kind, "exergue");
        assert.equal(chunk.quote_attribution, "Auteur");
    }
});

test("does not mark a callout as a quotation", () => {
    const chunks = chunkMarkdown(
        ["> [!ENCADRÉ]", ">", "> Un encadré de l’auteur.", "", "> Une citation.", ">", "> — Auteur", ""].join("\n"),
        "Titre",
    );

    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].quote_kind, undefined);
    assert.equal("quote_attribution" in chunks[0], false);
    assert.equal(chunks[1].quote_kind, "citation");
    assert.equal(chunks[1].quote_attribution, "Auteur");
});

test("does not mark a callout with a deduced title as a quotation", () => {
    const [chunk] = chunkMarkdown("> [!ENCADRÉ|déduit] Le problème\n>\n> Un encadré.\n", "Titre");

    assert.equal(chunk.quote_kind, undefined);
    assert.match(chunk.text, /\|déduit\] Le problème/u);
});
