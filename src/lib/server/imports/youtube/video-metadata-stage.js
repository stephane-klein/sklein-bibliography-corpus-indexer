// The metadata stage of a YouTube video. It saves the captions, so the markdown stage does
// not call YouTube.

import { buildImportStageCache, importObjectExists, readImportObjectText, writeImportObjectText } from "../cache.js";
import { withoutConversionRetry } from "../conversion-errors.js";
import { ConversionError } from "../converters/lib/errors.js";
import { createRequiredImportModel } from "../import-model.js";
import { createImportLlmCache } from "../llm-cache.js";
import { buildImportConfig, dumpYaml, parseYaml, resolveRootSlugs } from "../metadata.js";
import { findSlugConflictRootNanoid } from "../slug-conflict.js";
import { fixDocumentTitle, titleCaseOptions } from "../title-case.js";
import { AUTHORS_PROMPT_VERSION, proposeAuthors } from "./authors.js";
import { readCaptionLines } from "./captions.js";
import { listKnownAuthors, matchKnownAuthors, needsAuthorConfirmation } from "./known-authors.js";
import { CONFIG_NAME, TRANSCRIPT_NAME, VIDEO_NAME } from "./video-artifacts.js";
import { videoModelOptions } from "./video-source.js";
import { readYoutubeVideo } from "./yt-dlp.js";

const VIDEO_METADATA_CODE_VERSION = "2";

// Returns { video, vtt } from the cache, or from YouTube the first time.
async function loadVideo({ artifactPrefix, importRecord, signal, reportProgress }) {
    const videoKey = `${artifactPrefix}${VIDEO_NAME}`;
    const transcriptKey = `${artifactPrefix}${TRANSCRIPT_NAME}`;

    if (await importObjectExists(videoKey)) {
        const [videoText, vtt] = await Promise.all([videoKey, transcriptKey].map((key) => readImportObjectText(key)));

        return { video: JSON.parse(videoText), vtt };
    }

    reportProgress({ step: "video" });

    const { video, vtt } = await readYoutubeVideo(importRecord.source_url, { signal });

    if (readCaptionLines(vtt).length === 0) throw new ConversionError("The subtitles of this video contain no text");

    await writeImportObjectText(transcriptKey, vtt, { contentType: "text/vtt; charset=utf-8" });
    await writeImportObjectText(videoKey, JSON.stringify(video, null, 2), {
        contentType: "application/json; charset=utf-8",
    });

    return { video, vtt };
}

async function prepareConfig({ title, video, vtt, rootSlug, importRecord, stageRecord, signal, reportProgress }) {
    reportProgress({ step: "authors" });

    const knownAuthors = await listKnownAuthors();
    const proposal = await proposeAuthors({
        video,
        lines: readCaptionLines(vtt),
        knownAuthors,
        llm: await createRequiredImportModel({
            sourceLabel: "A video import",
            importRecord,
            stageRecord,
            signal,
            operation: "video_authors",
        }),
        cache: createImportLlmCache({ sourceSha256: importRecord.source_sha256 }),
    });

    return {
        ...buildImportConfig({
            importRecord,
            metadata: {
                authors: proposal.authors,
                language: video.language,
                original_published_date: video.published_date,
                source_kind: "video",
            },
            title,
            rootSlug,
        }),
        likely_dialogue: proposal.likely_dialogue,
    };
}

export async function runVideoMetadataStage({
    importRecord,
    stageRecord,
    checkpoint,
    signal,
    reportProgress,
    publishedRootSlug,
}) {
    const cache = buildImportStageCache({
        sourceSha256: importRecord.source_sha256,
        stage: "metadata",
        options: {
            root_nanoid: importRecord.root_nanoid,
            published_root_slug: publishedRootSlug,
            video: { ...videoModelOptions(), authors_prompt_version: AUTHORS_PROMPT_VERSION },
            ...titleCaseOptions(),
        },
        codeVersion: VIDEO_METADATA_CODE_VERSION,
    });
    const { artifactPrefix } = cache;
    const configKey = `${artifactPrefix}${CONFIG_NAME}`;

    await checkpoint();

    const { video, vtt } = await withoutConversionRetry(() =>
        loadVideo({ artifactPrefix, importRecord, signal, reportProgress }),
    );

    await checkpoint();

    const isCached = await importObjectExists(configKey);
    const cachedConfig = isCached ? parseYaml(await readImportObjectText(configKey)) : null;
    const title = cachedConfig?.title ?? (await fixDocumentTitle(video.title, { importRecord, stageRecord, signal }));
    const { rootSlug, titleSlug } = resolveRootSlugs({
        rootNanoid: importRecord.root_nanoid,
        title,
        publishedRootSlug,
    });
    const config =
        cachedConfig ??
        (await prepareConfig({ title, video, vtt, rootSlug, importRecord, stageRecord, signal, reportProgress }));

    if (!isCached) await writeImportObjectText(configKey, dumpYaml(config));

    // The corpus can have new authors since the proposal, so this check is not cached.
    const matched = matchKnownAuthors(config.bibliography.authors, await listKnownAuthors());
    const conflictRootNanoid = await findSlugConflictRootNanoid({
        importId: Number(importRecord.id),
        rootNanoid: importRecord.root_nanoid,
        titleSlug,
        sourceSha256: importRecord.source_sha256,
    });

    return {
        cacheKey: cache.cacheKey,
        artifactPrefix,
        result: {
            title,
            ...matched,
            likely_dialogue: config.likely_dialogue,
            channel: video.channel,
            language: video.language,
            original_published_date: video.published_date,
            video_duration_seconds: video.duration_seconds,
            subtitle_track: video.subtitle_track,
            subtitle_kind: video.subtitle_kind,
            source_kind: "video",
            title_slug: titleSlug,
            root_slug: rootSlug,
            artifacts: [CONFIG_NAME, VIDEO_NAME, TRANSCRIPT_NAME],
            cache_hit: isCached,
            slug_conflict_root_nanoid: conflictRootNanoid,
        },
        metadata: {
            title,
            title_slug: titleSlug,
            root_slug: rootSlug,
            slug_conflict_root_nanoid: conflictRootNanoid,
            authors_confirmation_required: needsAuthorConfirmation(matched),
        },
    };
}
