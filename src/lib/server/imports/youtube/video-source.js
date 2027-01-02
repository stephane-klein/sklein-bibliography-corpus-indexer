// What the markdown stage needs to know about a YouTube video.

import { resolveLlmConfig } from "#lib/server/llm.js";

import { readImportObjectText } from "../cache.js";
import { createRequiredImportModel } from "../import-model.js";
import { createImportLlmCache } from "../llm-cache.js";
import { dumpYaml, parseYaml } from "../metadata.js";
import { readCaptionLines } from "./captions.js";
import { listKnownAuthors, matchKnownAuthors } from "./known-authors.js";
import { SPEAKERS_PROMPT_VERSION } from "./speakers.js";
import { convertTranscript, TRANSCRIPT_PROMPT_VERSION } from "./transcript.js";
import { CONFIG_NAME, TRANSCRIPT_NAME, VIDEO_NAME } from "./video-artifacts.js";

export const VIDEO_MARKDOWN_PATH = "transcript.md";

export function videoModelOptions() {
    const { provider, model, reasoning_effort } = resolveLlmConfig();

    return { provider, model, reasoning_effort };
}

// The frontmatter is the metadata of the published document. Its keys are the keys of the
// videos that the youtube-to-markdown command converted.
export function buildVideoMarkdown({ config, video, sourceUrl, authors, body, report }) {
    const frontmatter = {
        title: config.title,
        nanoid: config.nanoid,
        source_url: sourceUrl,
        source_kind: "video",
        language: video.language,
        authors,
        ...(video.published_date ? { original_published_date: video.published_date } : {}),
        video_title: video.title,
        ...(video.channel ? { video_channel: video.channel } : {}),
        ...(video.duration_seconds ? { video_duration_seconds: video.duration_seconds } : {}),
        likely_dialogue: config.likely_dialogue,
        has_timecodes: report.paragraphs_with_timecode > 0,
        ...(report.speaker_attribution === "text" ? { speaker_attribution: "text" } : {}),
        transcript_source: "vtt",
        transcript_kind: video.subtitle_kind,
    };

    return `---\n${dumpYaml(frontmatter)}---\n\n${body}`;
}

async function convertVideo({ importRecord, stageRecord, metadataStage, checkpoint, signal, reportProgress }) {
    const [configText, videoText, vtt] = await Promise.all(
        [CONFIG_NAME, VIDEO_NAME, TRANSCRIPT_NAME].map((name) =>
            readImportObjectText(`${metadataStage.artifact_prefix}${name}`),
        ),
    );
    const config = parseYaml(configText);
    const video = JSON.parse(videoText);
    const proposal = matchKnownAuthors(config.bibliography.authors, await listKnownAuthors());
    const authors = importRecord.confirmed_authors ?? proposal.authors;
    const needsSpeakers = importRecord.speaker_attribution === "text" && config.likely_dialogue === true;
    const { body, report } = await convertTranscript({
        title: config.title,
        lines: readCaptionLines(vtt),
        video,
        speakers: needsSpeakers ? authors : null,
        llm: await createRequiredImportModel({
            sourceLabel: "A video import",
            importRecord,
            stageRecord,
            signal,
            operation: "video_transcript",
        }),
        cache: createImportLlmCache({ sourceSha256: importRecord.source_sha256 }),
        checkpoint,
        onProgress: reportProgress,
    });

    return new Map([
        [
            `markdown/${VIDEO_MARKDOWN_PATH}`,
            buildVideoMarkdown({
                config,
                video,
                sourceUrl: importRecord.source_url,
                authors,
                body,
                report,
            }),
        ],
        ["report.json", `${JSON.stringify(report, null, 2)}\n`],
    ]);
}

export const VIDEO_SOURCE = {
    kind: "video",
    convert: convertVideo,
    modelOptions: (importRecord) => ({
        ...videoModelOptions(),
        transcript_prompt_version: TRANSCRIPT_PROMPT_VERSION,
        confirmed_authors: importRecord.confirmed_authors ?? null,
        speaker_attribution: importRecord.speaker_attribution,
        speakers_prompt_version: SPEAKERS_PROMPT_VERSION,
    }),
    summarize: (report) => report,
};
