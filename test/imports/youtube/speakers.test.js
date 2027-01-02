import assert from "node:assert/strict";
import test from "node:test";

import { labelSpeakers } from "../../../src/lib/server/imports/youtube/speakers.js";
import { addTimecodes } from "../../../src/lib/server/imports/youtube/timecodes.js";
import { convertTranscript } from "../../../src/lib/server/imports/youtube/transcript.js";

const MARKDOWN = [
    "Bonjour Anne Martin. Comment allez-vous ?",
    "## La mémoire",
    "Très bien. La mémoire change tout le temps.",
    "[musique]",
    "Et pourquoi cela ?",
].join("\n\n");

const label = (answers, changes = {}) =>
    labelSpeakers({
        markdown: MARKDOWN,
        video: { title: "La mémoire", language: "fr" },
        speakers: ["Anne Martin", "Paul Durand"],
        llm: {
            provider: "test",
            model: "test",
            checkBudget() {},
            askJson: async () => ({ data: answers.shift(), cost: 0.001 }),
        },
        cache: { get: async () => undefined, set: async () => {} },
        checkpoint: async () => {},
        onProgress: () => {},
        ...changes,
    });

test("names the speaker of each paragraph and changes no word", async () => {
    const turns = [
        { start: 0, speaker: "Paul Durand" },
        { start: 2, speaker: "Anne Martin" },
        { start: 4, speaker: "Paul Durand" },
    ];
    const { markdown, report } = await label([{ turns }]);

    assert.equal(
        markdown,
        [
            "**Paul Durand :** Bonjour Anne Martin. Comment allez-vous ?",
            "## La mémoire",
            "**Anne Martin :** Très bien. La mémoire change tout le temps.",
            "[musique]",
            "**Paul Durand :** Et pourquoi cela ?",
        ].join("\n\n"),
    );
    assert.deepEqual(report, { speaker_attribution: "text", turns: 3, unidentified_share: 0, cost_usd: 0.001 });
});

test("splits a paragraph where the speaker changes", async () => {
    const { markdown } = await label([
        {
            turns: [
                { start: 1, speaker: "Anne Martin" },
                { start: 0, speaker: "Paul Durand" },
            ],
        },
    ]);

    assert.match(markdown, /^\*\*Paul Durand :\*\* Bonjour Anne Martin\.\n\n\*\*Anne Martin :\*\* Comment/);
});

test("never uses a name that is not in the list of the authors", async () => {
    const { markdown, report } = await label([
        {
            turns: [
                { start: 0, speaker: "Jean Inventé" },
                { start: 2, speaker: "Anne Martin" },
            ],
        },
    ]);

    assert.match(markdown, /^\*\*Intervenant non identifié :\*\* Bonjour/);
    assert.doesNotMatch(markdown, /Inventé/);
    assert.equal(report.unidentified_share, 2 / 5);
});

test("adds no name when the answer is not usable or has one voice", async () => {
    const failed = await label([null]);
    const single = await label([{ turns: [{ start: 0, speaker: "Anne Martin" }] }]);

    assert.deepEqual([failed.markdown, failed.report.speaker_attribution], [MARKDOWN, "failed"]);
    assert.deepEqual([single.markdown, single.report.speaker_attribution], [MARKDOWN, "single"]);
});

test("asks a long dialogue in several parts and gives the end of the part before", async () => {
    const questions = [];
    const llm = {
        provider: "test",
        model: "test",
        checkBudget() {},
        askJson: async ({ user }) => {
            questions.push(user);
            const start = questions.length === 1 ? 0 : 200;

            return { data: { turns: [{ start, speaker: start === 0 ? "Anne Martin" : "Paul Durand" }] }, cost: 0 };
        },
    };
    const markdown = Array.from({ length: 250 }, (_, index) => `Phrase ${index}.`).join("\n\n");
    const { report } = await label([], { markdown, llm });

    assert.equal(questions.length, 2);
    assert.match(questions[1].sentences, /^\[200\] Phrase 200\./);
    assert.match(questions[1].sentences_before, /Anne Martin: Phrase 199\.$/);
    assert.equal(report.turns, 2);
});

test("the name does not disturb the search of the timecode", () => {
    const { markdown } = addTimecodes("**Anne Martin :** La mémoire change tout le temps.", [
        { start: 65, text: "la mémoire change tout le temps" },
    ]);

    assert.equal(markdown, "[1:05] **Anne Martin :** La mémoire change tout le temps.");
});

test("does not ask who speaks when the import has no attribution", async () => {
    const text = "La mémoire change tout le temps.";
    const { body, report } = await convertTranscript({
        title: "La mémoire",
        lines: [{ start: 0, text }],
        llm: {
            provider: "test",
            model: "test",
            checkBudget() {},
            chat: async () => ({ content: text, finishReason: "stop", cost: 0 }),
        },
        cache: { get: async () => undefined, set: async () => {} },
        checkpoint: async () => {},
        onProgress: () => {},
    });

    assert.doesNotMatch(body, /\*\*/);
    assert.equal(report.speaker_attribution, "none");
});
