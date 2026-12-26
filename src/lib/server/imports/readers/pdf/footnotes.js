const ARROW_NOTE_MARKER = /^\[(\d+)\]\s*[↑↩]\s*/u;
const NUMBERED_NOTE_MARKER = /^\(?(\d+)\)?\s*[.)]\s*/u;
const SMALL_FONT_RATIO = 0.85;
const TARGET_TOLERANCE = 16;
const FOOTNOTE_TEXT = /^\[?(\d+)\]?$/u;

const runsOfLine = (line) => line.runs ?? [{ text: line.text, italic: false, bold: false }];

const sliceRuns = (runs, start) => {
    const result = [];
    let remaining = start;

    for (const run of runs) {
        const text = remaining >= run.text.length ? "" : remaining > 0 ? run.text.slice(remaining) : run.text;
        remaining = Math.max(0, remaining - run.text.length);
        if (!text) continue;

        const { link: _link, ...style } = run;
        result.push({ ...style, text });
    }

    return result;
};

const definitionCandidates = (definitions, link, label) => {
    const numericLabel = Number(label);

    return definitions
        .filter(
            (definition) =>
                (definition.label === label || Number(definition.label) === numericLabel) &&
                definition.lines.some((line) => line.page === link.targetPage),
        )
        .map((definition) => ({
            definition,
            distance: Math.min(
                ...definition.lines
                    .filter((line) => line.page === link.targetPage)
                    .flatMap((line) => [Math.abs(line.y + line.size - link.targetY), Math.abs(line.y - link.targetY)]),
            ),
        }))
        .sort((left, right) => left.distance - right.distance);
};

// Extracts endnotes from the small-font "[n] ↑ ..." blocks and pairs them
// with the internal link annotations that cover their text markers.
const noteMarkerOf = (pages, isArtifact, bodySize) => {
    const usesArrowMarkers = pages.some((page) =>
        page.lines.some(
            (line) =>
                !isArtifact(line) && line.size <= bodySize * SMALL_FONT_RATIO && ARROW_NOTE_MARKER.test(line.text),
        ),
    );

    return usesArrowMarkers ? ARROW_NOTE_MARKER : NUMBERED_NOTE_MARKER;
};

export const extractPdfFootnotes = ({ pages, isArtifact, bodySize }) => {
    const definitions = [];
    const sourceLines = new Set();
    const markerPattern = noteMarkerOf(pages, isArtifact, bodySize);
    let active = null;

    for (const page of pages) {
        const lines = page.lines.filter((line) => !isArtifact(line) && /[\p{L}\p{N}]/u.test(line.text));

        for (const line of lines) {
            const small = line.size <= bodySize * SMALL_FONT_RATIO;
            const marker = markerPattern.exec(line.text);

            if (small && marker) {
                const prefixLength = marker[0].length;
                const definition = {
                    label: marker[1],
                    startPage: page.page,
                    startY: line.y,
                    size: line.size,
                    lines: [
                        {
                            ...line,
                            text: line.text.slice(prefixLength),
                            runs: sliceRuns(runsOfLine(line), prefixLength),
                        },
                    ],
                    sourceLines: [line],
                    refs: [],
                };
                definitions.push(definition);
                sourceLines.add(line);
                active = definition;
                continue;
            }

            if (active && small) {
                active.lines.push({ ...line, runs: sliceRuns(runsOfLine(line), 0) });
                active.sourceLines.push(line);
                sourceLines.add(line);
                continue;
            }

            active = null;
        }
    }

    const seenLinks = new Set();
    let referenceCount = 0;

    for (const page of pages) {
        for (const line of page.lines) {
            if (sourceLines.has(line)) continue;

            for (const run of line.runs ?? []) {
                const link = run.link;
                if (!link || seenLinks.has(link)) continue;

                const match = FOOTNOTE_TEXT.exec(run.text.trim());
                if (!match) continue;

                const label = match[1];
                const candidates = definitionCandidates(definitions, link, label);
                const candidate =
                    candidates.find((item) => item.distance <= TARGET_TOLERANCE)?.definition ??
                    (candidates.length === 1 ? candidates[0].definition : null);
                if (!candidate) continue;

                referenceCount += 1;
                const reference = {
                    refId: `fnref-${referenceCount}`,
                    noteId: `fn-${referenceCount}`,
                    label,
                };
                link.footnote = reference;
                candidate.refs.push(reference);
                seenLinks.add(link);
            }
        }
    }

    for (const definition of definitions) {
        if (definition.refs.length === 0) continue;

        definition.sourceLines.forEach((line, index) => {
            if (index === 0) {
                line.footnoteDefinition = definition;
            } else {
                line.footnoteContinuation = true;
            }
        });
    }

    return definitions;
};
