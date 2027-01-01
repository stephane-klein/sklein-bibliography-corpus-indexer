import assert from "node:assert/strict";
import test from "node:test";

import { chunkMarkdown } from "../src/chunking.js";

test("keeps the timecode marker and extracts start_seconds", () => {
    const chunks = chunkMarkdown("[0:03] Bonjour.\n\n[1:02:03] Autre.\n", "Titre");

    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].start_seconds, 3);
    assert.equal(chunks[0].text, "[0:03] Bonjour.");
    assert.equal(chunks[1].start_seconds, 3723);
    assert.equal(chunks[1].text, "[1:02:03] Autre.");
});

test("omits start_seconds when the paragraph has no marker", () => {
    const [chunk] = chunkMarkdown("Bonjour.\n", "Titre");

    assert.equal("start_seconds" in chunk, false);
});

test("gives every chunk of a long paragraph the same start_seconds", () => {
    const paragraph = `[0:03] ${Array.from({ length: 1200 }, () => "mot").join(" ")}`;
    const chunks = chunkMarkdown(paragraph, "Titre");

    assert.ok(chunks.length > 1);

    for (const chunk of chunks) {
        assert.equal(chunk.start_seconds, 3);
    }
});

test("extracts quotation metadata from blockquotes", () => {
    const chunks = chunkMarkdown("> Il y a une nuit dans la nuit.\n>\n> — Joë BOUSQUET\n\nTexte.\n", "Titre");

    assert.equal(chunks[0].quote_kind, "exergue");
    assert.equal(chunks[0].quote_attribution, "Joë BOUSQUET");
    assert.equal(chunks[1].quote_kind, undefined);
});

test("does not mark a callout as a quotation", () => {
    const chunks = chunkMarkdown("> [!NOTE]\n>\n> Un encadré.\n\nTexte.\n", "Titre");

    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].quote_kind, undefined);
    assert.equal("quote_attribution" in chunks[0], false);
    assert.equal(chunks[1].quote_kind, undefined);
});

test("does not mark a callout with a deduced title as a quotation", () => {
    const [chunk] = chunkMarkdown("> [!ENCADRÉ|déduit] Le problème\n>\n> Un encadré.\n", "Titre");

    assert.equal(chunk.quote_kind, undefined);
    assert.match(chunk.text, /\|déduit\] Le problème/u);
});
