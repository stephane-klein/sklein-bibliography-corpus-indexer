function hasControlCharacter(value) {
    for (const character of value) {
        const code = character.codePointAt(0);

        if (code < 0x20 || code === 0x7f) return true;
    }

    return false;
}

export function validateArtifactRelativePath(rawPath) {
    if (typeof rawPath !== "string" || rawPath === "" || rawPath.includes("\\")) {
        return null;
    }

    const trimmed = rawPath.replace(/^\/+|\/+$/g, "");
    const segments = trimmed.split("/");

    if (
        segments.some(
            (segment) => segment === "" || segment === "." || segment === ".." || hasControlCharacter(segment),
        )
    ) {
        return null;
    }

    return segments;
}

// Maps a requested artifact path to its key in the imports bucket. Regular
// stages resolve under their cache prefix. The index stage exposes the
// published final book folder instead of its small cache prefix.
export function resolveArtifactBaseKey({ stage, artifactPrefix, rootSlug, relativePath }) {
    const segments = validateArtifactRelativePath(relativePath);

    if (!segments) return null;

    if (stage === "index") {
        if (typeof rootSlug !== "string" || rootSlug === "") return null;
        if (segments[0] !== "books" || segments[1] !== rootSlug) return null;

        const rest = segments.slice(2);

        return {
            baseKey: rest.length > 0 ? `books/${rootSlug}/${rest.join("/")}` : `books/${rootSlug}`,
            target: "final",
        };
    }

    if (typeof artifactPrefix !== "string" || artifactPrefix === "") return null;

    const prefix = artifactPrefix.endsWith("/") ? artifactPrefix : `${artifactPrefix}/`;

    return {
        baseKey: `${prefix}${segments.join("/")}`,
        target: "cache",
    };
}
