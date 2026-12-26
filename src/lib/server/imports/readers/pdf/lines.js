const MIN_LINE_TOLERANCE = 2.5;
const LINE_TOLERANCE_RATIO = 0.35;
const MIN_SPACE_GAP = 1.5;
const SPACE_GAP_RATIO = 0.18;
const TOP_BAND_RATIO = 0.15;
const BOTTOM_BAND_RATIO = 0.13;

const PUNCTUATION_START = /^[,.;:!?»)\]]/;
const ELISION_END = /[-'’]$/;
const BLANK_SPACES = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
const SOFT_HYPHENS = /[\u00ad\u200b\u200c\u200d]/g;
const ABBREVIATIONS = new Set([
    "ann",
    "ap",
    "append",
    "art",
    "av",
    "bibl",
    "cf",
    "ch",
    "chap",
    "coll",
    "concl",
    "éd",
    "env",
    "fasc",
    "fig",
    "ibid",
    "id",
    "introd",
    "liv",
    "ms",
    "mss",
    "n",
    "no",
    "op",
    "p",
    "part",
    "pl",
    "pp",
    "sec",
    "suppl",
    "t",
    "tome",
    "trad",
    "vol",
]);

const ITALIC_START = "\uE000";
const ITALIC_END = "\uE001";
const BOLD_START = "\uE002";
const BOLD_END = "\uE003";
const FOOTNOTE_OPEN_BASE = 0xe100;
const FOOTNOTE_CLOSE_BASE = 0xe200;
const FOOTNOTE_LINK_LIMIT = 256;
const STYLE_MARKER = /[\uE000-\uE003\uE100-\uE2FF]/g;

const DROP_CAP = /^\p{L}$/u;
const SUPERSCRIPT_TEXT = /^(?:\[|\()?[\d*†‡]+(?:\]|\))?$/u;

export const normalizeText = (value) =>
    value
        .replace(SOFT_HYPHENS, "")
        .replace(BLANK_SPACES, " ")
        .replace(/\s+/g, " ")
        .replace(/\s+([,.;:!?»])/g, "$1")
        .replace(/([,;:])(?=[A-Za-zÀ-ÿ])/g, "$1 ")
        .replace(/(\p{Ll}+)\.(?=\s+\p{Ll})/gu, (match, word) => (ABBREVIATIONS.has(word.toLowerCase()) ? match : word))
        .replace(/•(?=\p{Ll})/gu, "")
        .replace(/>>/g, "»")
        .replace(/<</g, "«")
        .trim();

const medianSize = (fragments) => {
    const sizes = fragments
        .flatMap((fragment) => Array(Math.max(1, fragment.str.length)).fill(fragment.fontSize))
        .sort((left, right) => left - right);
    return sizes[Math.floor(sizes.length / 2)] ?? 0;
};

const styleWrap = (text, fragment) => {
    let result = text;

    if (fragment.bold) result = `${BOLD_START}${result}${BOLD_END}`;
    if (fragment.italic) result = `${ITALIC_START}${result}${ITALIC_END}`;

    return result;
};

const parseStyledRuns = (marked, links = []) => {
    const runs = [];
    const stack = [];
    let currentLink = null;

    for (const character of marked) {
        const code = character.charCodeAt(0);

        if (character === ITALIC_START) {
            stack.push("italic");
            continue;
        }

        if (character === BOLD_START) {
            stack.push("bold");
            continue;
        }

        if (character === ITALIC_END || character === BOLD_END) {
            const style = character === ITALIC_END ? "italic" : "bold";
            const index = stack.lastIndexOf(style);
            if (index >= 0) stack.splice(index, 1);
            continue;
        }

        if (code >= FOOTNOTE_OPEN_BASE && code < FOOTNOTE_OPEN_BASE + FOOTNOTE_LINK_LIMIT) {
            currentLink = links[code - FOOTNOTE_OPEN_BASE] ?? null;
            continue;
        }

        if (code >= FOOTNOTE_CLOSE_BASE && code < FOOTNOTE_CLOSE_BASE + FOOTNOTE_LINK_LIMIT) {
            currentLink = null;
            continue;
        }

        const italic = stack.includes("italic");
        const bold = stack.includes("bold");
        const last = runs[runs.length - 1];
        const same = last && last.italic === italic && last.bold === bold && (last.link ?? null) === currentLink;

        if (same) {
            runs[runs.length - 1] = { ...last, text: last.text + character };
        } else {
            runs.push({ text: character, italic, bold, ...(currentLink ? { link: currentLink } : {}) });
        }
    }

    return runs;
};

const joinFragments = (fragments, fontSize, links = []) => {
    let marked = "";
    let previous = null;

    for (const fragment of fragments) {
        if (previous) {
            const gap = fragment.x - (previous.x + previous.width);
            const threshold = Math.max(MIN_SPACE_GAP, fontSize * SPACE_GAP_RATIO);
            const noSpace =
                previous.dropCap === true ||
                PUNCTUATION_START.test(fragment.str) ||
                ELISION_END.test(previous.str) ||
                gap < threshold;

            if (!noSpace) {
                const sameStyle = previous.italic === fragment.italic && previous.bold === fragment.bold;
                marked += sameStyle ? styleWrap(" ", previous) : " ";
            }
        }

        const piece = styleWrap(fragment.str, fragment);

        if (Number.isInteger(fragment.linkIndex) && fragment.linkIndex < FOOTNOTE_LINK_LIMIT) {
            marked +=
                String.fromCharCode(FOOTNOTE_OPEN_BASE + fragment.linkIndex) +
                piece +
                String.fromCharCode(FOOTNOTE_CLOSE_BASE + fragment.linkIndex);
        } else {
            marked += piece;
        }

        previous = fragment;
    }

    const normalized = normalizeText(marked);

    return {
        text: normalized.replace(STYLE_MARKER, ""),
        runs: parseStyledRuns(normalized, links),
    };
};

const groupBounds = (fragments) => {
    const sorted = [...fragments].sort((left, right) => left.x - right.x);
    const size = medianSize(sorted);

    return {
        fragments: sorted,
        y: sorted.reduce((total, fragment) => total + fragment.y, 0) / sorted.length,
        x0: Math.min(...sorted.map((fragment) => fragment.x)),
        x1: Math.max(...sorted.map((fragment) => fragment.x + fragment.width)),
        size,
    };
};

const isDropCapFragment = (fragment, pageBodySize) =>
    fragment.fontSize >= Math.max(20, pageBodySize * 1.8) && DROP_CAP.test(fragment.str.trim());

const isSuperscriptFragment = (fragment, maxFontSize) => {
    const text = fragment.str.trim();

    return fragment.fontSize < maxFontSize * 0.7 && text.length > 0 && text.length <= 6 && SUPERSCRIPT_TEXT.test(text);
};

const attachSuperscripts = (groups, superscripts, pageBodySize) => {
    const result = [...groups];
    const unplaced = [];

    for (const fragment of superscripts) {
        const candidates = result
            .map((group) => {
                const size = medianSize(group.fragments);
                const bounds = groupBounds(group.fragments);
                const verticalOffset = fragment.y - group.y;

                if (
                    size < pageBodySize * 0.85 ||
                    verticalOffset < -size * 0.15 ||
                    verticalOffset > size * 0.9 ||
                    fragment.x < bounds.x0 - 2 ||
                    fragment.x > bounds.x1 + size * 2
                ) {
                    return null;
                }

                return { group, distance: Math.abs(verticalOffset) };
            })
            .filter((candidate) => candidate !== null)
            .sort((left, right) => left.distance - right.distance);

        if (candidates.length > 0) {
            candidates[0].group.fragments.push(fragment);
        } else {
            unplaced.push(fragment);
        }
    }

    return [...result, ...unplaced.map((fragment) => ({ y: fragment.y, fragments: [fragment] }))];
};

const attachDropCaps = (groups, dropCaps) => {
    const result = [...groups];

    for (const dropCap of dropCaps) {
        const candidate = result
            .map((group) => {
                const bounds = groupBounds(group.fragments);
                const distance = group.y - dropCap.y;

                if (
                    distance <= 0 ||
                    distance > Math.max(40, dropCap.fontSize * 0.9) ||
                    bounds.x0 < dropCap.x + dropCap.width * 0.3
                ) {
                    return null;
                }

                return { group, distance };
            })
            .filter((item) => item !== null)
            .sort((left, right) => left.distance - right.distance)[0];

        if (candidate) {
            candidate.group.fragments.push({ ...dropCap, dropCap: true });
        } else {
            result.push({ y: dropCap.y, fragments: [dropCap] });
        }
    }

    return result;
};

export const extractPageLines = ({ pageNumber, view, items, fontStyles = null, links = [] }) => {
    const [viewX0, viewY0, viewX1, viewY1] = view;
    const pageWidth = viewX1 - viewX0;
    const pageHeight = viewY1 - viewY0;

    const fragments = items
        .filter((item) => item?.str != null && item.str.trim() !== "" && Array.isArray(item.transform))
        .map((item) => {
            const fontSize = Math.hypot(item.transform[2], item.transform[3]) || item.height || 10;
            const style = fontStyles?.get(item.fontName) ?? {};
            return {
                str: item.str,
                x: item.transform[4],
                y: item.transform[5],
                width: item.width ?? 0,
                fontSize,
                italic: style.italic === true,
                bold: style.bold === true,
            };
        })
        .sort((left, right) => right.y - left.y || left.x - right.x);

    const pageBodySize = medianSize(fragments);
    const maxFontSize = Math.max(...fragments.map((fragment) => fragment.fontSize), 0);

    for (const fragment of fragments) {
        const text = fragment.str.trim();

        if (fragment.fontSize > maxFontSize * 0.85 || !SUPERSCRIPT_TEXT.test(text)) continue;

        const centerX = fragment.x + fragment.width / 2;
        const centerY = fragment.y + fragment.fontSize / 2;
        const linkIndex = links.findIndex(
            (link) =>
                centerX >= link.rect[0] - 1 &&
                centerX <= link.rect[2] + 1 &&
                centerY >= link.rect[1] - 1 &&
                centerY <= link.rect[3] + 1,
        );

        if (linkIndex >= 0) fragment.linkIndex = linkIndex;
    }

    const dropCaps = fragments.filter((fragment) => isDropCapFragment(fragment, pageBodySize));
    const superscripts = fragments.filter(
        (fragment) => !dropCaps.includes(fragment) && isSuperscriptFragment(fragment, maxFontSize),
    );
    const regular = fragments.filter((fragment) => !dropCaps.includes(fragment) && !superscripts.includes(fragment));

    const groups = [];
    for (const fragment of regular) {
        const tolerance = Math.max(MIN_LINE_TOLERANCE, fragment.fontSize * LINE_TOLERANCE_RATIO);
        const group = groups.find((candidate) => Math.abs(candidate.y - fragment.y) <= tolerance);
        if (group) {
            group.fragments.push(fragment);
        } else {
            groups.push({ y: fragment.y, fragments: [fragment] });
        }
    }

    const finalGroups = attachDropCaps(attachSuperscripts(groups, superscripts, pageBodySize), dropCaps);

    const lines = finalGroups.map((group) => {
        const fragmentsInLine = [...group.fragments].sort((left, right) => left.x - right.x);
        const fontSize = medianSize(fragmentsInLine);
        const joined = joinFragments(fragmentsInLine, fontSize, links);
        const x0 = Math.min(...fragmentsInLine.map((fragment) => fragment.x));
        const x1 = Math.max(...fragmentsInLine.map((fragment) => fragment.x + fragment.width));
        const text = joined.text;

        return {
            page: pageNumber,
            text,
            runs: joined.runs,
            x0,
            x1,
            y: group.y,
            size: fontSize,
            words: text.split(/\s+/).filter(Boolean).length,
            centered: Math.abs((x0 + x1) / 2 - (viewX0 + viewX1) / 2) < pageWidth * 0.07,
            upper: /\p{L}/u.test(text) && text === text.toLocaleUpperCase("fr"),
            allBold: fragmentsInLine.length > 0 && fragmentsInLine.every((fragment) => fragment.bold),
            artifact:
                group.y > viewY1 - pageHeight * TOP_BAND_RATIO || group.y < viewY0 + pageHeight * BOTTOM_BAND_RATIO,
        };
    });

    lines.sort((left, right) => right.y - left.y);
    const left = Math.min(...lines.filter((line) => !line.artifact).map((line) => line.x0), pageWidth);

    return { page: pageNumber, view, width: pageWidth, height: pageHeight, lines, left };
};

export const artifactKey = (text) => text.replace(/\d+/g, "#");

export const countArtifactCandidates = (pages) => {
    const counts = new Map();
    for (const page of pages) {
        for (const line of page.lines) {
            if (!line.artifact) continue;
            const key = artifactKey(line.text);
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
    }
    return counts;
};

export const createArtifactFilter = (pages, bodySize = 10) => {
    const counts = countArtifactCandidates(pages);
    const pagesWithBody = new Set(
        pages
            .filter((page) =>
                page.lines.some(
                    (line) =>
                        !line.artifact &&
                        /[\p{L}\p{N}]/u.test(line.text) &&
                        (/\p{Ll}/u.test(line.text) || line.text.length > 20),
                ),
            )
            .map((page) => page.page),
    );

    return (line) => {
        if (!line.artifact) return false;
        if (/^\s*[0-9IVXLCDMO]+\s*$/i.test(line.text)) return true;
        if (!/\p{Ll}/u.test(line.text) && line.text.length <= 5) return true;
        if (line.upper && line.size <= bodySize * 0.95 && line.text.length < 60 && pagesWithBody.has(line.page)) {
            return true;
        }
        return (counts.get(artifactKey(line.text)) ?? 0) >= 3 && line.text.length < 60;
    };
};

export const measureBodySize = (pages, isArtifact) => {
    const sizes = new Map();
    for (const page of pages) {
        for (const line of page.lines) {
            if (isArtifact(line) || line.text.length <= 20) continue;
            const size = Math.round(line.size * 2) / 2;
            sizes.set(size, (sizes.get(size) ?? 0) + line.text.length);
        }
    }
    const ranked = [...sizes].sort((left, right) => right[1] - left[1]);
    return ranked[0]?.[0] ?? 10;
};

export const measureBodyColumn = (pages, isArtifact, bodySize) => {
    const lines = pages.flatMap((page) =>
        page.lines.filter(
            (line) =>
                !isArtifact(line) &&
                line.text.length >= 20 &&
                Math.abs(line.size - bodySize) <= bodySize * 0.15 &&
                /\p{L}/u.test(line.text),
        ),
    );

    if (lines.length === 0) return null;

    const leftCounts = new Map();
    for (const line of lines) {
        const key = Math.round(line.x0 * 2) / 2;
        leftCounts.set(key, (leftCounts.get(key) ?? 0) + 1);
    }

    const left = [...leftCounts].sort((a, b) => b[1] - a[1])[0][0];
    const edges = lines.map((line) => line.x1).sort((a, b) => a - b);
    const right = edges[Math.floor((edges.length - 1) * 0.95)];

    return { left, right };
};
