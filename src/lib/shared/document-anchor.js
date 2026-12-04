const CHUNK_HASH = /^#?chunk-(\d{1,9})$/u;

// Reads the chunk index from a location hash such as "#chunk-42". The page
// receives the hash both with and without the leading "?".
export function chunkIndexFromHash(hash) {
    if (typeof hash !== "string") {
        return null;
    }

    const match = CHUNK_HASH.exec(hash);

    if (!match) {
        return null;
    }

    const index = Number(match[1]);

    return Number.isSafeInteger(index) ? index : null;
}

// A block records the first and last chunk it contains. A long paragraph
// split into several chunks keeps one block, so a link to any chunk of the
// range opens that block.
export function chunkRangeContains(start, end, index) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || !Number.isInteger(index)) {
        return false;
    }

    return start <= index && index <= end;
}
