const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]);
const ID_FOLDERS = new Set(["shorts", "live", "embed"]);

function parseHttpUrl(value) {
    const text = String(value ?? "").trim();

    try {
        const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);

        return url.protocol === "https:" || url.protocol === "http:" ? url : null;
    } catch {
        return null;
    }
}

function videoIdCandidate(url) {
    const host = url.hostname.toLowerCase();
    const [folder, id] = url.pathname.split("/").filter((segment) => segment !== "");

    if (host === "youtu.be") return folder;
    if (!YOUTUBE_HOSTS.has(host)) return null;
    if (folder === "watch") return url.searchParams.get("v");

    return ID_FOLDERS.has(folder) ? id : null;
}

// Returns the id of the video that a YouTube URL names, or null. A playlist or a channel
// names no video.
export function parseYoutubeVideoId(value) {
    const url = parseHttpUrl(value);
    const id = url && videoIdCandidate(url);

    return VIDEO_ID.test(id ?? "") ? id : null;
}

export const youtubeVideoUrl = (videoId) => `https://www.youtube.com/watch?v=${videoId}`;
