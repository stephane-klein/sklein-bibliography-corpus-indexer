import { ConversionError } from "../converters/lib/errors.js";

const SUPPORTED_LANGUAGES = new Set(["fr", "en"]);
const UNFINISHED_LIVE_STATES = new Set(["is_live", "is_upcoming", "post_live"]);

const baseLanguage = (tag) =>
    String(tag ?? "")
        .toLowerCase()
        .split("-", 1)[0];

const isAudioTrack = (format) =>
    format.vcodec === "none" && format.acodec && format.acodec !== "none" && Boolean(format.language);

// YouTube adds dubbed audio tracks, and the language field of the video can then name one
// of them. The original track has the highest language preference.
export function findOriginalLanguage(info) {
    const [original] = (info.formats ?? [])
        .filter((format) => isAudioTrack(format))
        .toSorted((left, right) => (right.language_preference ?? -1) - (left.language_preference ?? -1));

    return baseLanguage(original?.language ?? info.language);
}

const findTrack = (tracks, language, suffix = "") => {
    const names = Object.keys(tracks ?? {}).filter((name) => name.endsWith(suffix) && baseLanguage(name) === language);

    return names.find((name) => name === `${language}${suffix}`) ?? names[0] ?? null;
};

// Prefers the subtitles that a person wrote. The name of the automatic captions of the
// original audio ends with "-orig". The other automatic captions can be translations.
export function findSubtitleTrack(info, language) {
    const manual = findTrack(info.subtitles, language);

    if (manual) return { name: manual, kind: "manual" };

    const automatic =
        findTrack(info.automatic_captions, language, "-orig") ?? findTrack(info.automatic_captions, language);

    return automatic ? { name: automatic, kind: "automatic" } : null;
}

const isoDate = (value) =>
    /^\d{8}$/.test(value ?? "") ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}` : null;

// Keeps the part of the yt-dlp answer that the import uses. Throws when the video cannot
// give a transcript.
export function describeVideo(info) {
    if (UNFINISHED_LIVE_STATES.has(info.live_status)) {
        throw new ConversionError(
            "This live video is not finished. Import it when YouTube has published the recording.",
        );
    }

    const language = findOriginalLanguage(info);

    if (!SUPPORTED_LANGUAGES.has(language)) {
        throw new ConversionError(`Unsupported video language "${language || "unknown"}" (supported: fr, en)`);
    }

    const track = findSubtitleTrack(info, language);

    if (!track) throw new ConversionError(`This video has no subtitles in its original language (${language})`);

    return {
        video_id: info.id,
        title: String(info.title ?? "").trim() || info.id,
        channel: info.channel ?? info.uploader ?? null,
        channel_id: info.channel_id ?? null,
        description: info.description ?? "",
        language,
        published_date: isoDate(info.release_date) ?? isoDate(info.upload_date),
        duration_seconds: Number.isFinite(info.duration) && info.duration >= 1 ? Math.round(info.duration) : null,
        subtitle_track: track.name,
        subtitle_kind: track.kind,
    };
}
