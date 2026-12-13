const LEADING_TIMECODE = /^\s*\[((?:\d{1,3}:)?[0-5]?\d:[0-5]\d)\]\s*/u;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);

// Reads a "mm:ss" or "h:mm:ss" label and returns whole seconds. The label is
// the text inside the brackets, without the brackets.
export function parseTimecode(label) {
    if (typeof label !== "string") {
        return null;
    }

    const parts = label.split(":");

    if (parts.length < 2 || parts.length > 3) {
        return null;
    }

    const values = parts.map(Number);

    if (values.some((value) => !Number.isInteger(value) || value < 0)) {
        return null;
    }

    if (values.at(-1) > 59 || values.at(-2) > 59) {
        return null;
    }

    return values.reduce((total, value) => total * 60 + value, 0);
}

// Finds a timecode marker at the start of a paragraph. The length covers the
// brackets and the whitespace after them, so a caller can remove the marker.
export function leadingTimecode(text) {
    if (typeof text !== "string") {
        return null;
    }

    const match = LEADING_TIMECODE.exec(text);

    if (!match) {
        return null;
    }

    const seconds = parseTimecode(match[1]);

    if (seconds === null) {
        return null;
    }

    return { seconds, label: match[1], length: match[0].length };
}

export function formatTimecode(seconds) {
    if (!Number.isInteger(seconds) || seconds < 0) {
        return null;
    }

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const rest = seconds % 60;

    if (hours > 0) {
        return `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
    }

    return `${minutes}:${String(rest).padStart(2, "0")}`;
}

// Builds a YouTube deep link at the given second. Other hosts return null, so
// the page can show a plain timecode badge instead of a dead link.
export function youtubeUrlAt(sourceUrl, seconds) {
    if (!Number.isInteger(seconds) || seconds < 0) {
        return null;
    }

    let url;

    try {
        url = new URL(sourceUrl);
    } catch {
        return null;
    }

    const host = url.hostname.toLowerCase();

    if (host === "youtu.be") {
        url.searchParams.set("t", `${seconds}s`);

        return url.href;
    }

    if (!YOUTUBE_HOSTS.has(host)) {
        return null;
    }

    if (url.pathname === "/watch" || url.pathname.startsWith("/shorts/")) {
        url.searchParams.set("t", `${seconds}s`);

        return url.href;
    }

    if (url.pathname.startsWith("/embed/")) {
        url.searchParams.set("start", String(seconds));

        return url.href;
    }

    return null;
}
