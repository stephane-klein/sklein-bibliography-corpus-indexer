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

const joinFragments = (fragments, fontSize) => {
    let text = "";
    let previous = null;
    for (const fragment of fragments) {
        if (previous) {
            const gap = fragment.x - (previous.x + previous.width);
            const threshold = Math.max(MIN_SPACE_GAP, fontSize * SPACE_GAP_RATIO);
            const noSpace = PUNCTUATION_START.test(fragment.str) || ELISION_END.test(previous.str) || gap < threshold;
            if (!noSpace) text += " ";
        }
        text += fragment.str;
        previous = fragment;
    }
    return normalizeText(text);
};

export const extractPageLines = ({ pageNumber, view, items }) => {
    const [viewX0, viewY0, viewX1, viewY1] = view;
    const pageWidth = viewX1 - viewX0;
    const pageHeight = viewY1 - viewY0;

    const fragments = items
        .filter((item) => item?.str != null && item.str.trim() !== "" && Array.isArray(item.transform))
        .map((item) => {
            const fontSize = Math.hypot(item.transform[2], item.transform[3]) || item.height || 10;
            return {
                str: item.str,
                x: item.transform[4],
                y: item.transform[5],
                width: item.width ?? 0,
                fontSize,
            };
        })
        .sort((left, right) => right.y - left.y || left.x - right.x);

    const groups = [];
    for (const fragment of fragments) {
        const tolerance = Math.max(MIN_LINE_TOLERANCE, fragment.fontSize * LINE_TOLERANCE_RATIO);
        const group = groups.find((candidate) => Math.abs(candidate.y - fragment.y) <= tolerance);
        if (group) {
            group.fragments.push(fragment);
        } else {
            groups.push({ y: fragment.y, fragments: [fragment] });
        }
    }

    const lines = groups.map((group) => {
        group.fragments.sort((left, right) => left.x - right.x);
        const fontSize = medianSize(group.fragments);
        const text = joinFragments(group.fragments, fontSize);
        const x0 = Math.min(...group.fragments.map((fragment) => fragment.x));
        const x1 = Math.max(...group.fragments.map((fragment) => fragment.x + fragment.width));
        return {
            page: pageNumber,
            text,
            x0,
            x1,
            y: group.y,
            size: fontSize,
            words: text.split(/\s+/).filter(Boolean).length,
            centered: Math.abs((x0 + x1) / 2 - (viewX0 + viewX1) / 2) < pageWidth * 0.07,
            upper: /\p{L}/u.test(text) && text === text.toLocaleUpperCase("fr"),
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
