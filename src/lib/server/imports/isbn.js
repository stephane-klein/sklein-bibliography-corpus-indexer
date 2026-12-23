const ISBN10_PATTERN = /^\d{9}[\dX]$/;
const ISBN13_PATTERN = /^(?:97[89])\d{10}$/;

function isValidIsbn10(code) {
    let sum = 0;

    for (let index = 0; index < 10; index++) {
        const digit = code[index] === "X" ? 10 : Number(code[index]);
        sum += (10 - index) * digit;
    }

    return sum % 11 === 0;
}

function isValidIsbn13(code) {
    let sum = 0;

    for (let index = 0; index < 13; index++) {
        const digit = Number(code[index]);
        sum += index % 2 === 0 ? digit : digit * 3;
    }

    return sum % 10 === 0;
}

// Normalizes one ISBN-10 or ISBN-13 value from a source metadata field.
// Accepts urn:isbn: prefixes, ISBN labels, hyphens and spaces. Returns an
// empty string when the value is not a valid ISBN.
export function normalizeIsbn(value) {
    if (typeof value !== "string") return "";

    let text = value
        .trim()
        .replace(/^urn:isbn:/i, "")
        .replace(/^isbn(?:-1[03])?\s*:?\s*/i, "")
        .trim();

    if (text === "") return "";

    text = text.replace(/[-\s]/g, "").toUpperCase();

    if (ISBN13_PATTERN.test(text) && isValidIsbn13(text)) {
        return text;
    }

    if (ISBN10_PATTERN.test(text) && isValidIsbn10(text)) {
        return text;
    }

    return "";
}

// Returns the first valid ISBN from source metadata values, preferring an
// ISBN-13 when both an ISBN-10 and an ISBN-13 are present.
export function findIsbn(values) {
    const list = Array.isArray(values) ? values.flat(Infinity) : [values];
    const found = [];

    for (const value of list) {
        const isbn = normalizeIsbn(value);

        if (isbn !== "") {
            found.push(isbn);
        }
    }

    return found.find((isbn) => isbn.length === 13) ?? found[0] ?? "";
}
