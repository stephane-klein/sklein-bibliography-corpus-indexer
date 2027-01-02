import assert from "node:assert/strict";
import test from "node:test";

import { buildImportDocuments } from "../../../src/lib/server/imports/book-files.js";
import { buildChunkDocument } from "../../../src/lib/server/imports/chunks-stage.js";
import { resolveArtifactBaseKey } from "../../../src/lib/server/imports/artifacts.js";
import { youtubeSourceSha256 } from "../../../src/lib/server/imports/create-youtube-import.js";
import { buildNodeSyncBody } from "../../../src/lib/server/imports/index-stage.js";
import { parseMarkdown } from "../../../src/lib/server/imports/markdown-files.js";
import { validateContentNodeSyncRequest } from "../../../src/lib/server/content-node-sync-request.js";
import { proposeAuthors } from "../../../src/lib/server/imports/youtube/authors.js";
import { captionsText, readCaptionLines, splitCaptionLines } from "../../../src/lib/server/imports/youtube/captions.js";
import { matchKnownAuthors, needsAuthorConfirmation } from "../../../src/lib/server/imports/youtube/known-authors.js";
import { addTimecodes } from "../../../src/lib/server/imports/youtube/timecodes.js";
import { convertTranscript } from "../../../src/lib/server/imports/youtube/transcript.js";
import { buildVideoMarkdown } from "../../../src/lib/server/imports/youtube/video-source.js";
import { describeVideo } from "../../../src/lib/server/imports/youtube/video.js";
import { explainYtDlpError } from "../../../src/lib/server/imports/youtube/yt-dlp.js";
import { parseYoutubeVideoId } from "../../../src/lib/shared/youtube-url.js";

const ID = "ZKiqvj-qrK8";

const memoryCache = () => {
    const entries = new Map();

    return {
        entries,
        get: async (key) => entries.get(key),
        set: async (key, value) => void entries.set(key, value),
    };
};

const modelStub = (answers) => ({
    provider: "test",
    model: "test-model",
    reasoning_effort: "none",
    checkBudget() {},
    chat: async () => answers.shift(),
    askJson: async () => answers.shift(),
});

const videoInfo = (changes = {}) => ({
    id: ID,
    title: "Une vidéo",
    channel: "Une chaîne",
    duration: 396.6,
    upload_date: "20261213",
    language: "en",
    live_status: "not_live",
    formats: [
        { vcodec: "none", acodec: "opus", language: "en-US", language_preference: 5 },
        { vcodec: "none", acodec: "opus", language: "fr-FR", language_preference: 10 },
    ],
    subtitles: {},
    automatic_captions: { en: [], "en-orig": [], fr: [], "fr-orig": [] },
    ...changes,
});

test("reads the video id of the usual YouTube URLs", () => {
    const urls = [
        `https://www.youtube.com/watch?v=${ID}`,
        `https://www.youtube.com/watch?v=${ID}&list=PL123&t=42s`,
        `youtube.com/watch?v=${ID}`,
        `https://m.youtube.com/watch?v=${ID}`,
        `https://youtu.be/${ID}?si=abc`,
        `https://www.youtube.com/shorts/${ID}`,
        `https://www.youtube.com/live/${ID}?feature=share`,
        `  https://www.youtube.com/embed/${ID}  `,
    ];

    assert.deepEqual(
        urls.map((url) => parseYoutubeVideoId(url)),
        urls.map(() => ID),
    );
});

test("refuses a URL that does not name one YouTube video", () => {
    const urls = [
        "",
        null,
        "https://www.youtube.com/playlist?list=PL123",
        "https://www.youtube.com/@MonsieurPhi",
        `https://example.com/watch?v=${ID}`,
        `https://youtube.com.example.com/watch?v=${ID}`,
        "https://www.youtube.com/watch?v=short",
        `ftp://www.youtube.com/watch?v=${ID}`,
    ];

    assert.deepEqual(
        urls.map((url) => parseYoutubeVideoId(url)),
        urls.map(() => null),
    );
});

test("the fingerprint of a video depends only on its id", () => {
    assert.match(youtubeSourceSha256(ID), /^sha256:[0-9a-f]{64}$/);
    assert.notEqual(youtubeSourceSha256(ID), youtubeSourceSha256("cHmLvkvLKKI"));
});

test("takes the language of the original audio track, not the language field", () => {
    const video = describeVideo(videoInfo());

    assert.equal(video.language, "fr");
    assert.equal(video.subtitle_track, "fr-orig");
    assert.equal(video.subtitle_kind, "automatic");
    assert.equal(video.published_date, "2026-12-13");
    assert.equal(video.duration_seconds, 397);
});

test("prefers the subtitles that a person wrote", () => {
    const video = describeVideo(videoInfo({ subtitles: { de: [], fr: [] } }));

    assert.deepEqual([video.subtitle_track, video.subtitle_kind], ["fr", "manual"]);
});

test("uses the language field when no audio track names its language", () => {
    assert.equal(describeVideo(videoInfo({ formats: [], language: "en" })).language, "en");
});

test("refuses a video that cannot give a transcript", () => {
    assert.throws(() => describeVideo(videoInfo({ automatic_captions: {} })), /no subtitles/);
    assert.throws(() => describeVideo(videoInfo({ live_status: "is_live" })), /not finished/);
    assert.throws(() => describeVideo(videoInfo({ formats: [], language: "de" })), /Unsupported video language "de"/);
});

test("does not retry an error that comes back at each try", () => {
    const explain = (stderr) => explainYtDlpError({ stderr }).name;

    assert.equal(explain("ERROR: [youtube] x: Private video. Sign in"), "ConversionError");
    assert.equal(explain("ERROR: [youtube] x: Sign in to confirm you’re not a bot."), "ConversionError");
    assert.equal(explain("WARNING: old\nERROR: [youtube] x: HTTP Error 503"), "Error");
    assert.equal(explainYtDlpError({ code: "ENOENT" }).name, "ConversionError");
});

test("keeps each repeated line of the automatic captions once", () => {
    const vtt = [
        "WEBVTT",
        "Kind: captions",
        "",
        "00:00:00.079 --> 00:00:01.629 align:start position:0%",
        " ",
        "Nous<00:00:00.320><c> avons</c><00:00:00.480><c> réussi</c>",
        "",
        "00:00:01.629 --> 00:00:01.639 align:start position:0%",
        "Nous avons réussi",
        " ",
        "",
        "00:00:01.639 --> 00:00:03.350 align:start position:0%",
        "Nous avons réussi",
        "&gt;&gt; à l&#39;emporter",
        "",
        "01:00:02.500 --> 01:00:03.000",
        "Merci",
    ].join("\r\n");

    assert.deepEqual(readCaptionLines(vtt), [
        { start: 0.079, text: "Nous avons réussi" },
        { start: 1.639, text: ">> à l'emporter" },
        { start: 3602.5, text: "Merci" },
    ]);
});

test("cuts a long transcript at the longest pause and keeps every line", () => {
    const lines = Array.from({ length: 40 }, (_, index) => ({
        start: index + (index >= 18 ? 30 : 0),
        text: `ligne numéro ${String(index).padStart(2, "0")}`,
    }));
    const parts = splitCaptionLines(lines, 320);

    assert.deepEqual(parts.flat(), lines);
    assert.equal(parts[0].length, 18);
    assert.ok(parts.every((part) => captionsText(part).length <= 320));
});

test("dates the paragraphs, also when the model corrected the first words", () => {
    const lines = [
        { start: 0, text: "bonjour à tous et bienvenue dans cette vidéo" },
        { start: 65, text: "aujourd'hui on parle de Chris de Fœuil et de la" },
        { start: 70, text: "critique de la philosophie antique" },
        { start: 3700, text: "merci à tous et à bientôt" },
    ];
    const { markdown, paragraphs, aligned } = addTimecodes(
        [
            "## Introduction",
            "Bonjour à tous et bienvenue dans cette vidéo.",
            "Aujourd'hui, on parle de Christophe Feuille et de la critique de la philosophie antique.",
            "Un paragraphe absolument étranger aux sous-titres.",
            "Merci à tous, et à bientôt !",
        ].join("\n\n"),
        lines,
    );

    assert.deepEqual(
        markdown.split("\n\n").map((block) => /^\[[\d:]+\]|^##/.exec(block)?.[0] ?? null),
        ["##", "[0:00]", "[1:05]", null, "[1:01:40]"],
    );
    assert.deepEqual([paragraphs, aligned], [4, 3]);
});

test("gives an author the spelling of the corpus", () => {
    const known = ["Jean-Luc Mélenchon", "Thibaut Giraud"];

    assert.deepEqual(matchKnownAuthors(["jean luc melenchon", "Jean-Luc Mélenchon"], known), {
        authors: ["Jean-Luc Mélenchon"],
        unknown_authors: [],
    });
    assert.deepEqual(matchKnownAuthors(["Thibaut Giraud", "Danièle Obono"], known).unknown_authors, ["Danièle Obono"]);
});

test("asks for a confirmation when an author is new or when nobody is proposed", () => {
    assert.equal(needsAuthorConfirmation({ authors: ["A B"], unknown_authors: [] }), false);
    assert.equal(needsAuthorConfirmation({ authors: ["A B"], unknown_authors: ["A B"] }), true);
    assert.equal(needsAuthorConfirmation({ authors: [], unknown_authors: [] }), true);
});

test("keeps the proposal of the authors in the cache", async () => {
    const cache = memoryCache();
    const context = {
        video: describeVideo(videoInfo({ description: "Avec Danièle Obono" })),
        lines: [{ start: 0, text: "bonjour" }],
        knownAuthors: [],
        cache,
    };
    const answer = { data: { authors: ["Danièle Obono", "", 3], likely_dialogue: "yes" }, cost: 0.001 };
    const proposal = await proposeAuthors({ ...context, llm: modelStub([answer]) });

    assert.deepEqual(proposal, { authors: ["Danièle Obono"], likely_dialogue: null });
    assert.deepEqual(await proposeAuthors({ ...context, llm: modelStub([]) }), proposal);
});

test("fails when the model does not answer with authors", async () => {
    await assert.rejects(
        proposeAuthors({
            video: describeVideo(videoInfo()),
            lines: [],
            knownAuthors: [],
            llm: modelStub([{ data: null, cost: 0 }]),
            cache: memoryCache(),
        }),
        /no authors/,
    );
});

const SPOKEN_LINES = [
    { start: 0, text: "bonjour à tous on va parler de la mémoire" },
    { start: 12, text: "la mémoire c'est une chose étrange" },
    { start: 20, text: "elle change chaque fois qu'on la regarde" },
];

const convert = (answers, changes = {}) =>
    convertTranscript({
        title: "La mémoire",
        lines: SPOKEN_LINES,
        llm: modelStub(answers),
        cache: memoryCache(),
        checkpoint: async () => {},
        onProgress: () => {},
        ...changes,
    });

test("builds a dated transcript with one title", async () => {
    const content = [
        "# La mémoire",
        "Bonjour à tous, on va parler de la mémoire.",
        "## Une chose étrange",
        "La mémoire, c'est une chose étrange. Elle change chaque fois qu'on la regarde.",
    ].join("\n\n");
    const { body, report } = await convert([{ content, finishReason: "stop", cost: 0.002 }]);

    assert.equal(
        body,
        [
            "# La mémoire",
            "[0:00] Bonjour à tous, on va parler de la mémoire.",
            "## Une chose étrange",
            "[0:12] La mémoire, c'est une chose étrange. Elle change chaque fois qu'on la regarde.\n",
        ].join("\n\n"),
    );
    assert.equal(report.kept_share, 1);
    assert.equal(report.added_words, 0);
    assert.equal(report.paragraphs_with_timecode, 2);
    assert.equal(report.cost_usd, 0.002);
});

test("refuses a summary and an answer that stops too early", async () => {
    await assert.rejects(
        convert([{ content: "Une vidéo sur la mémoire.", finishReason: "stop", cost: 0 }]),
        /not a faithful transcript/,
    );
    await assert.rejects(
        convert([{ content: captionsText(SPOKEN_LINES), finishReason: "length", cost: 0 }]),
        /stopped before the end/,
    );
});

const CONFIG = {
    title: "La mémoire : 2e partie",
    nanoid: "aaaaaaaaaa",
    slug: "aaaaaaaaaa-la-memoire",
    bibliography: {
        authors: ["Nom Proposé"],
        language: "fr",
        source_kind: "video",
        original_published_date: "2026-12-13",
    },
    likely_dialogue: false,
};

function videoFiles() {
    const raw = buildVideoMarkdown({
        config: CONFIG,
        video: describeVideo(videoInfo()),
        sourceUrl: `https://www.youtube.com/watch?v=${ID}`,
        authors: ["Nom Confirmé"],
        body: "# La mémoire : 2e partie\n\n[0:12] La mémoire, c'est une chose étrange.\n",
        report: { paragraphs_with_timecode: 1, speaker_attribution: "text" },
    });

    return [{ relativePath: "transcript.md", raw, ...parseMarkdown(raw) }];
}

test("publishes a video as one document with its URL and its confirmed authors", () => {
    const body = buildNodeSyncBody({ config: CONFIG, files: videoFiles() });
    const [node, ...others] = validateContentNodeSyncRequest(body).upsert;

    assert.equal(others.length, 0);
    assert.equal(node.parent_slug, null);
    assert.equal(node.source_url, `https://www.youtube.com/watch?v=${ID}`);
    assert.equal(node.source_kind, "video");
    assert.equal(node.video_duration_seconds, 397);
    assert.equal(node.original_published_date, "2026-12-13");
    assert.deepEqual(node.authors, ["Nom Confirmé"]);
    assert.equal(node.markdown_source_file, "videos/aaaaaaaaaa-la-memoire/markdown/transcript.md");
    assert.equal(node.metadata.likely_dialogue, false);
    assert.equal(node.metadata.speaker_attribution, "text");
});

test("the chunks of a video keep their time", () => {
    const [document] = buildImportDocuments({ config: CONFIG, files: videoFiles() });
    const { manifest, chunks } = buildChunkDocument(document);

    assert.equal(manifest.source_file, "videos/aaaaaaaaaa-la-memoire/markdown/transcript.md");
    assert.equal(chunks.find(({ text }) => text.includes("étrange")).start_seconds, 12);
    assert.ok(chunks.every((chunk) => chunk.heading_path.startsWith(CONFIG.title)));
});

test("serves the published files of a video", () => {
    const resolve = (relativePath) =>
        resolveArtifactBaseKey({ stage: "index", artifactPrefix: null, rootSlug: CONFIG.slug, relativePath });

    assert.equal(resolve(`videos/${CONFIG.slug}/`).baseKey, `videos/${CONFIG.slug}`);
    assert.equal(resolve("videos/another/"), null);
    assert.equal(resolve(`pages/${CONFIG.slug}/`), null);
});
