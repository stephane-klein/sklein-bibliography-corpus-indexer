import assert from "node:assert/strict";
import test from "node:test";

import { embeddingTextOf, hashEmbeddingInputs } from "../src/embedding-inputs.js";

const chunks = [
    { heading_path: "Book > Chapter", text: "First paragraph." },
    { heading_path: "Book > Chapter", text: "Second paragraph." },
];

test("builds the text sent to the embedding model", () => {
    assert.equal(embeddingTextOf(chunks[0]), "Book > Chapter\n\nFirst paragraph.");
});

test("removes a leading timecode from the embedding input", () => {
    assert.equal(
        embeddingTextOf({ heading_path: "Video", text: "[1:02:03] Bonjour le monde." }),
        "Video\n\nBonjour le monde.",
    );
    assert.equal(embeddingTextOf({ heading_path: "Video", text: "Bonjour le monde." }), "Video\n\nBonjour le monde.");
});

test("hashes the embedding inputs in the sha256 format", () => {
    assert.match(hashEmbeddingInputs(chunks), /^sha256:[0-9a-f]{64}$/);
    assert.equal(hashEmbeddingInputs(chunks), hashEmbeddingInputs(chunks));
});

test("changes when a chunk text changes", () => {
    const changed = [chunks[0], { ...chunks[1], text: "Other." }];

    assert.notEqual(hashEmbeddingInputs(chunks), hashEmbeddingInputs(changed));
});

test("changes when the chunk order changes", () => {
    assert.notEqual(hashEmbeddingInputs(chunks), hashEmbeddingInputs([chunks[1], chunks[0]]));
});

test("prefixes a quotation input with its attribution", () => {
    assert.equal(
        embeddingTextOf({
            heading_path: "Volume 1",
            quote_kind: "exergue",
            quote_attribution: "Joë BOUSQUET",
            text: "> Il y a une nuit dans la nuit.",
        }),
        "Volume 1\n\nQuoted passage (epigraph, attributed to Joë BOUSQUET; not the document author):\n" +
            "> Il y a une nuit dans la nuit.",
    );
});
