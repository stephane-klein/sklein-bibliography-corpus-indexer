const ENTITIES = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
};

const decodeEntities = (value) =>
    value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code) => {
        if (ENTITIES[code.toLowerCase()]) return ENTITIES[code.toLowerCase()];

        if (code[0] === "#") {
            const radix = code[1] === "x" || code[1] === "X" ? 16 : 10;
            const digits = radix === 16 ? code.slice(2) : code.slice(1);
            const point = Number.parseInt(digits, radix);

            return Number.isFinite(point) ? String.fromCodePoint(point) : match;
        }

        return match;
    });

const normalizeChar = (value) => {
    const expanded = value.replace(/œ/gi, "oe").replace(/æ/gi, "ae");

    return expanded
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
};

export const titleKey = (value) => [...decodeEntities(value)].map(normalizeChar).join("");
