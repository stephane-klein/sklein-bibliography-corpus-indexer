import assert from "node:assert/strict";
import test from "node:test";

import { citationUrl, clampInteger, normalizeWords, toSemanticResult } from "../src/lib/server/mcp/semantic-search.js";

test("normalizes author and title words", () => {
    assert.deepEqual(normalizeWords("Thibaut Giraud"), ["Thibaut", "Giraud"]);
    assert.deepEqual(normalizeWords(["Thibaut", "Giraud"]), ["Thibaut", "Giraud"]);
    assert.deepEqual(normalizeWords(undefined), []);
});

test("clamps paging values", () => {
    assert.equal(clampInteger(undefined, { fallback: 1, min: 1, max: 20 }), 1);
    assert.equal(clampInteger(0, { fallback: 1, min: 1, max: 20 }), 1);
    assert.equal(clampInteger(25, { fallback: 10, min: 1, max: 20 }), 20);
});

test("maps a hybrid result", () => {
    const result = toSemanticResult(
        {
            id: 83,
            nanoid: "abc",
            title: "Title",
            authors: ["Thibaut Giraud"],
            original_published_date: "2017-05-24",
            video_duration_seconds: 819,
            source_url: "https://example.test",
            kind: "book",
            derivative_kind: "translation",
            derivative_variant: "literary",
            speaker_attribution: "text",
            bestChunk: { heading_path: "A > B", chunk_index: 41, content: "Un extrait." },
            distance: 0.2,
            bm25Rank: 3,
            vectorRank: 1,
            rrf: 0.03,
        },
        "https://bibliography.test/",
    );

    assert.equal(result.content_node_id, 83);
    assert.equal(result.video_duration_seconds, 819);
    assert.equal(result.kind, "book");
    assert.equal(result.derivative_kind, "translation");
    assert.equal(result.derivative_variant, "literary");
    assert.equal(result.speaker_attribution, "text");
    assert.equal(result.chunk_index, 41);
    assert.equal(result.timecode_seconds, null);
    assert.equal(result.timecode_url, null);
    assert.equal(result.excerpt, "Un extrait.");
    assert.equal(result.bm25_rank, 3);
    assert.equal(result.vector_rank, 1);
    assert.equal(result.url, "https://bibliography.test/documents/abc/#chunk-41");
});

test("maps the timecode of a video passage", () => {
    const result = toSemanticResult({
        id: 85,
        nanoid: "ghi",
        title: "Video",
        source_url: "https://www.youtube.com/watch?v=nurQ-jxwM7s",
        bestChunk: {
            heading_path: "Video",
            chunk_index: 2,
            start_seconds: 3,
            content: "[0:03] Un extrait.",
        },
    });

    assert.equal(result.timecode_seconds, 3);
    assert.equal(result.timecode_url, "https://www.youtube.com/watch?v=nurQ-jxwM7s&t=3s");
});

test("maps a BM25-only result and strips mark tags", () => {
    const result = toSemanticResult({
        id: 84,
        nanoid: "def",
        title: "Title",
        authors: [],
        snippets: ["<mark>limite</mark> de l&#x27;utilitarisme &amp; de la morale"],
    });

    assert.equal(result.excerpt, "limite de l'utilitarisme & de la morale");
    assert.equal(result.video_duration_seconds, null);
    assert.equal(result.chunk_index, null);
    assert.equal(result.heading_path, null);
    assert.equal(result.url, null);
});

test("builds an absolute citation url with an optional chunk anchor", () => {
    assert.equal(
        citationUrl({ origin: "https://bibliography.test/", nanoid: "abc", chunkIndex: 7 }),
        "https://bibliography.test/documents/abc/#chunk-7",
    );
    assert.equal(
        citationUrl({ origin: "https://bibliography.test", nanoid: "abc" }),
        "https://bibliography.test/documents/abc/",
    );
    assert.equal(citationUrl({ origin: null, nanoid: "abc", chunkIndex: 7 }), null);
    assert.equal(citationUrl({ origin: "https://bibliography.test", nanoid: null }), null);
});

test("maps quotation metadata from the best chunk", () => {
    const result = toSemanticResult({
        id: 86,
        nanoid: "jkl",
        title: "Book",
        authors: ["Bernard Stiegler"],
        bestChunk: {
            heading_path: "Volume 1 > AVANT-PROPOS",
            chunk_index: 4,
            quote_kind: "exergue",
            quote_attribution: "Joë BOUSQUET",
            content: "Il y a une nuit dans la nuit. — Joë BOUSQUET",
        },
    });

    assert.equal(result.quote_kind, "exergue");
    assert.equal(result.quote_attribution, "Joë BOUSQUET");
});
