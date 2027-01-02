const NANOID_PATTERN = /^[0-9a-z]{10}$/;
const MAX_DOCUMENT_OFFSET = 10_000_000;
// Each page repeats the warning, because a client can read a page without the first one.
const SPEAKERS_WARNING =
    "<!-- WARNING: a model deduced the speaker names of this transcript from the text. Some names can be wrong. Do not present an attribution as certain; check it in the video before you quote. -->";
const OUTLINE_TRUNCATED_MARKER = "[outline truncated:";

export function isValidNanoid(value) {
    return typeof value === "string" && NANOID_PATTERN.test(value);
}

export function clampDocumentOffset(value) {
    if (!Number.isInteger(value)) return 0;

    return Math.min(Math.max(value, 0), MAX_DOCUMENT_OFFSET);
}

export function nextOffsetFor({ offset, pageChars, totalChars }) {
    const next = offset + pageChars;

    return next < totalChars ? next : null;
}

export function buildDocumentHeader({
    nanoid,
    offset,
    nextOffset,
    totalChars,
    isContainer,
    sections,
    videoDurationSeconds = null,
    speakerAttribution = null,
    url = null,
}) {
    const parts = [
        `nanoid=${nanoid}`,
        `offset=${offset}`,
        `next_offset=${nextOffset ?? "null"}`,
        `total_chars=${totalChars}`,
        `container=${isContainer}`,
    ];

    if (isContainer) parts.push(`sections=${sections}`);
    if (Number.isInteger(videoDurationSeconds) && videoDurationSeconds > 0) {
        parts.push(`video_duration_seconds=${videoDurationSeconds}`);
    }
    if (url) parts.push(`url=${url}`);

    if (speakerAttribution) parts.push(`speaker_attribution=${speakerAttribution}`);

    const header = `<!-- readDocument ${parts.join(" ")} -->`;

    return speakerAttribution === "text" ? `${header}\n${SPEAKERS_WARNING}` : header;
}

export function escapeTableCell(value) {
    return String(value ?? "")
        .replaceAll("|", "\\|")
        .replaceAll(/\s+/g, " ")
        .trim();
}

function plainText(value) {
    return String(value ?? "")
        .replaceAll(/\s+/g, " ")
        .trim();
}

export function formatDocumentPage({ header, content }) {
    return `${header}\n${content}`;
}

export function formatOutline({ title, rows, maxCharacters }) {
    const lines = [`# ${plainText(title)}`, "", "This node is a container. Read a section with readDocument:", ""];

    if (rows.length === 0) {
        lines.push("This container has no sections.");

        return lines.join("\n");
    }

    lines.push("| depth | nanoid | title | kind | chars | tokens |");
    lines.push("| --- | --- | --- | --- | --- | --- |");

    let used = lines.join("\n").length;
    let shown = 0;

    for (const row of rows) {
        const line =
            `| ${row.depth} | ${row.nanoid} | ${escapeTableCell(row.title)} | ` +
            `${row.is_container ? "container" : "markdown"} | ${row.chars} | ${row.tokens} |`;

        if (shown > 0 && used + line.length + 1 > maxCharacters) break;

        lines.push(line);
        used += line.length + 1;
        shown += 1;
    }

    if (shown < rows.length) {
        lines.push("", `${OUTLINE_TRUNCATED_MARKER} ${shown} of ${rows.length} sections]`);
    }

    return lines.join("\n");
}

export function isTruncatedOutline(text) {
    return text.includes(OUTLINE_TRUNCATED_MARKER);
}
