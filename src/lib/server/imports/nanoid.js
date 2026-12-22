import { randomBytes } from "node:crypto";

const NANOID_PATTERN = /^[0-9a-z]{10}$/;
const NANOID_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const NANOID_LENGTH = 10;
// 252 is the largest multiple of 36 below 256. Bytes 252 to 255 are rejected, so
// every character is equally likely.
const NANOID_BYTE_LIMIT = 252;

// Returns the value as written when it is a nanoid, null otherwise.
export function normalizeNanoid(value) {
    return typeof value === "string" && NANOID_PATTERN.test(value) ? value : null;
}

// Reads an optional nanoid from a source. A value that is present and invalid
// is an error: falling back to a generated nanoid would silently move the
// node's /documents/<nanoid>/ links.
export function parseNanoid(value, label) {
    if (value === undefined || value === null) {
        return null;
    }

    const nanoid = normalizeNanoid(value);

    if (nanoid === null) {
        throw new Error(`${label}: nanoid must be 10 lowercase base36 characters`);
    }

    return nanoid;
}

// Generates a nanoid with the same alphabet and length as the nanoid domain and
// generate_nanoid() in PostgreSQL.
export function generateNanoid() {
    while (true) {
        const characters = [...randomBytes(NANOID_LENGTH * 2)]
            .filter((byte) => byte < NANOID_BYTE_LIMIT)
            .map((byte) => NANOID_ALPHABET[byte % NANOID_ALPHABET.length]);

        if (characters.length >= NANOID_LENGTH) {
            return characters.slice(0, NANOID_LENGTH).join("");
        }
    }
}

// Refuses two sources that claim the same nanoid. The registry lets a caller
// check several books in one import run: pass the same Map to every call.
export function assertUniqueNanoids(entries, registry = new Map()) {
    for (const entry of entries) {
        if (entry.nanoid === undefined || entry.nanoid === null) {
            continue;
        }

        const previous = registry.get(entry.nanoid);

        if (previous !== undefined) {
            throw new Error(`duplicate nanoid ${entry.nanoid} in ${previous} and ${entry.source}`);
        }

        registry.set(entry.nanoid, entry.source);
    }

    return registry;
}
