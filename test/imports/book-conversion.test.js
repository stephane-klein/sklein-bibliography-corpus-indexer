import assert from "node:assert/strict";
import test from "node:test";

import { summarizePdfReport } from "../../src/lib/server/imports/book-conversion.js";

const REPORT = {
    pages: { transcribed: 10, kept: 9 },
    suspect_pages: [{ page: 4 }],
    structure_problems: [{ page: 2 }, { page: 4 }],
    orphan_notes: [],
    estimated_cost_usd: 0.1,
    words: { pages: 100, book: 100 },
};

test("summarizes the word differences and the note problems of a PDF", () => {
    const clean = summarizePdfReport(REPORT);

    assert.deepEqual(clean.flagged_pages, [2, 4]);
    assert.deepEqual([clean.words, clean.missing_words, clean.added_words], [100, 0, 0]);
    assert.deepEqual(clean.note_problems, []);

    const flawed = summarizePdfReport({
        ...REPORT,
        words: { pages: 100, book: 100, missing: { xx: 1 }, added: { xxe: 1 } },
        section_words: { missing: { mot: 2 }, added: {} },
        unmatched_calls: [{ page: 173, label: "25" }],
        note_problems: ["Note 3 is missing"],
    });

    assert.deepEqual([flawed.missing_words, flawed.missing_word_list], [3, ["xx", "mot"]]);
    assert.deepEqual([flawed.added_words, flawed.added_word_list], [1, ["xxe"]]);
    assert.deepEqual(flawed.note_problems, ["Page 173: note 25 has no text", "Note 3 is missing"]);
});
