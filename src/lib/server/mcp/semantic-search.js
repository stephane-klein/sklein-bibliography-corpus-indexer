import { leadingTimecode, youtubeUrlAt } from "#lib/shared/video-timecode.js";

export function normalizeWords(value) {
    const values = Array.isArray(value) ? value : [value];

    return values
        .filter((entry) => typeof entry === "string")
        .flatMap((entry) => entry.trim().split(/\s+/u))
        .filter((word) => word.length > 0);
}

export function clampInteger(value, { fallback, min, max }) {
    if (!Number.isInteger(value)) return fallback;

    return Math.min(Math.max(value, min), max);
}

export function cleanExcerpt(text) {
    return text
        .replaceAll("<mark>", "")
        .replaceAll("</mark>", "")
        .replaceAll("&#x27;", "'")
        .replaceAll("&#39;", "'")
        .replaceAll("&quot;", '"')
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&amp;", "&");
}

// Absolute link to the cited passage on the site. The page resolves a chunk
// index to the block that holds it, so a chunk split from a long paragraph
// still opens the paragraph.
export function citationUrl({ origin, nanoid, chunkIndex = null }) {
    if (typeof origin !== "string" || origin.length === 0 || typeof nanoid !== "string" || nanoid.length === 0) {
        return null;
    }

    const base = `${origin.replace(/\/+$/u, "")}/documents/${nanoid}/`;

    return Number.isInteger(chunkIndex) ? `${base}#chunk-${chunkIndex}` : base;
}

export function toSemanticResult(document, origin = null) {
    const chunk = document.bestChunk ?? null;
    const excerpt = chunk?.content ?? document.snippets?.[0] ?? null;
    const timecodeSeconds = Number.isInteger(chunk?.start_seconds)
        ? chunk.start_seconds
        : (leadingTimecode(chunk?.content)?.seconds ?? null);

    return {
        content_node_id: document.id ?? null,
        nanoid: document.nanoid,
        url: citationUrl({ origin, nanoid: document.nanoid, chunkIndex: chunk?.chunk_index ?? null }),
        title: document.title,
        authors: document.authors ?? [],
        original_published_date: document.original_published_date,
        video_duration_seconds: document.video_duration_seconds ?? null,
        source_url: document.source_url,
        kind: document.kind ?? null,
        derivative_kind: document.derivative_kind ?? null,
        derivative_variant: document.derivative_variant ?? null,
        speaker_attribution: document.speaker_attribution ?? null,
        chunk_index: chunk?.chunk_index ?? null,
        heading_path: chunk?.heading_path ?? null,
        quote_kind: chunk?.quote_kind ?? null,
        quote_attribution: chunk?.quote_attribution ?? null,
        timecode_seconds: timecodeSeconds,
        timecode_url: timecodeSeconds === null ? null : youtubeUrlAt(document.source_url, timecodeSeconds),
        excerpt: excerpt === null ? null : cleanExcerpt(excerpt),
        distance: document.distance ?? null,
        bm25_rank: document.bm25Rank ?? null,
        vector_rank: document.vectorRank ?? null,
        rrf: document.rrf ?? null,
    };
}
