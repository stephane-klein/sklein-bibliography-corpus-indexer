const INTERNAL_PATH_PATTERN = /^\/(?!\/)[^\s\\]*$/u;
const INTERNAL_ORIGIN = "http://internal.invalid";

function hasControlCharacter(value) {
    return [...value].some((character) => {
        const codePoint = character.codePointAt(0);

        return codePoint <= 0x1f || codePoint === 0x7f;
    });
}

export function isInternalPath(value) {
    if (typeof value !== "string") {
        return false;
    }

    const trimmed = value.trim();

    if (!INTERNAL_PATH_PATTERN.test(trimmed) || hasControlCharacter(trimmed)) {
        return false;
    }

    try {
        return new URL(trimmed, INTERNAL_ORIGIN).origin === INTERNAL_ORIGIN;
    } catch {
        return false;
    }
}

export function safeReturnPath(value, fallback = "/") {
    return isInternalPath(value) ? value.trim() : fallback;
}
