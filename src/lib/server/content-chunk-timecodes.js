import { leadingTimecode } from "#lib/shared/video-timecode.js";

// The upgrade compares the new Markdown with the imported chunk text. The
// marker and the line wrapping changed, so the comparison ignores both.
export function normalizeChunkText(text) {
    const value = typeof text === "string" ? text : "";
    const marker = leadingTimecode(value);
    const withoutMarker = marker ? value.slice(marker.length) : value;

    return withoutMarker.replace(/\s+/gu, " ").trim();
}

// Decides what to write before anything is written. The endpoint refuses the
// whole request when a chunk is missing or its text changed: a shifted chunk
// index would attach the wrong timecode to a paragraph.
export function planStartSecondsUpdate({ existingChunks, requestedChunks }) {
    const existingByIndex = new Map(existingChunks.map((chunk) => [chunk.chunk_index, chunk]));
    const updates = [];
    const unchanged = [];
    const missing = [];
    const mismatched = [];

    for (const requested of requestedChunks) {
        const existing = existingByIndex.get(requested.chunk_index);

        if (!existing) {
            missing.push(requested.chunk_index);
            continue;
        }

        if (normalizeChunkText(existing.content) !== normalizeChunkText(requested.text)) {
            mismatched.push(requested.chunk_index);
            continue;
        }

        if (existing.start_seconds !== requested.start_seconds) {
            updates.push({ chunk_index: requested.chunk_index, start_seconds: requested.start_seconds });
        } else {
            unchanged.push(requested.chunk_index);
        }
    }

    return { updates, unchanged, missing, mismatched };
}
