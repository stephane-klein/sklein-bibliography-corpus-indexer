const SEPARATOR_PATTERN = /^---\s*$/u;
const FENCE_PATTERN = /^\s*(`{3,}|~{3,})(.*)$/u;

// A slide separator is a `---` line surrounded by blank lines. The blank lines
// keep a Setext heading (`Title` followed by `---`) from becoming a separator.
// A separator inside a fenced code block is part of the code, not a boundary.
export function splitSlides(source) {
    const normalized = String(source ?? "").replaceAll("\r\n", "\n");
    const lines = normalized.split("\n");
    const slides = [];
    let current = [];
    let fenceMarker = null;

    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        const fence = FENCE_PATTERN.exec(line);

        if (fence) {
            const marker = fence[1];

            if (!fenceMarker) {
                fenceMarker = marker;
            } else if (marker[0] === fenceMarker[0] && marker.length >= fenceMarker.length) {
                fenceMarker = null;
            }

            current.push(line);
            continue;
        }

        const previous = lines[index - 1] ?? "";
        const next = lines[index + 1] ?? "";
        const isSeparator =
            !fenceMarker && SEPARATOR_PATTERN.test(line) && previous.trim() === "" && next.trim() === "";

        if (isSeparator) {
            slides.push(current.join("\n").trim());
            current = [];
        } else {
            current.push(line);
        }
    }

    slides.push(current.join("\n").trim());

    return slides.filter((slide) => slide.length > 0);
}
