const SUPPORTED_LANGUAGES = new Set(["fr", "en"]);

function baseLanguage(value) {
    if (typeof value !== "string") return "";

    return value.trim().toLowerCase().split(/[-_]/, 1)[0];
}

// Returns the normalized language code for an imported source, or null when
// the metadata carries no language. Regional and script tags such as fr-FR or
// en-US-Latn keep their primary subtag. Any other language fails here so the
// import stops before the paid stages run.
export function resolveImportLanguage(value) {
    const tag = typeof value === "string" ? value.trim() : "";

    if (tag === "") return null;

    const base = baseLanguage(tag);

    if (!SUPPORTED_LANGUAGES.has(base)) {
        throw new Error(`Unsupported source language "${tag}" (supported: fr, en)`);
    }

    return base;
}

// Resolves the language extracted from the file, falling back to Open Library
// only when the file has no supported language. A supported file language wins.
export function resolveImportLanguageWithFallback(value, fallback) {
    const tag = typeof value === "string" ? value.trim() : "";

    if (tag !== "") {
        const base = baseLanguage(tag);

        if (SUPPORTED_LANGUAGES.has(base)) return base;

        const fallbackBase = baseLanguage(fallback);

        if (SUPPORTED_LANGUAGES.has(fallbackBase)) return fallbackBase;

        throw new Error(`Unsupported source language "${tag}" (supported: fr, en)`);
    }

    return resolveImportLanguage(fallback);
}
