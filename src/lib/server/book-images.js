const IMAGE_CONTENT_TYPES = new Map([
    ["avif", "image/avif"],
    ["gif", "image/gif"],
    ["jpeg", "image/jpeg"],
    ["jpg", "image/jpeg"],
    ["png", "image/png"],
    ["webp", "image/webp"],
]);

function hasControlCharacter(value) {
    for (const character of value) {
        const code = character.codePointAt(0);

        if (code < 0x20 || code === 0x7f) return true;
    }

    return false;
}

export function validateBookImagePath(path) {
    if (typeof path !== "string" || path === "" || path.includes("\\")) {
        return null;
    }

    const segments = path.split("/");

    if (
        segments.some(
            (segment) =>
                segment === "" ||
                segment === "." ||
                segment === ".." ||
                hasControlCharacter(segment) ||
                segment.includes("\\"),
        )
    ) {
        return null;
    }

    const fileName = segments[segments.length - 1];
    const extension = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase() : "";
    const contentType = IMAGE_CONTENT_TYPES.get(extension);

    if (!contentType) {
        return null;
    }

    return { segments, fileName, contentType };
}

export function bookImageObjectKey(rootSlug, path) {
    const valid = validateBookImagePath(path);

    if (
        !valid ||
        typeof rootSlug !== "string" ||
        rootSlug === "" ||
        rootSlug.includes("/") ||
        rootSlug.includes("..")
    ) {
        return null;
    }

    return `books/${rootSlug}/markdown/images/${valid.segments.join("/")}`;
}

// A document Markdown file references book images as `images/<file>`. Turn
// that local reference into the authenticated document image route. External
// URLs, data URLs and other relative paths stay unchanged.
export function resolveDocumentImageSource(nanoid, source) {
    if (typeof source !== "string") {
        return null;
    }

    const match = /^(?:\.\/)?images\/(.+)$/u.exec(source);

    if (!match) {
        return null;
    }

    const valid = validateBookImagePath(match[1]);

    if (!valid) {
        return null;
    }

    return `/documents/${encodeURIComponent(nanoid)}/images/${valid.segments.map((segment) => encodeURIComponent(segment)).join("/")}`;
}
