const SLIDE_HASH = /^#?\/(\d{1,9})$/u;

// Reads the zero-based slide index from a location hash such as "#/3".
// Returns null for an invalid hash or a position outside the deck.
export function slideIndexFromHash(hash, count) {
    if (typeof hash !== "string" || !Number.isInteger(count) || count < 1) {
        return null;
    }

    const match = SLIDE_HASH.exec(hash);

    if (!match) {
        return null;
    }

    const position = Number(match[1]);

    if (position < 1 || position > count) {
        return null;
    }

    return position - 1;
}

export function slideHash(index) {
    return `#/${index + 1}`;
}
