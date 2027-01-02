const SUPPORTED_LANGUAGES = new Set(["fr", "en"]);
// MARC 21 and ISO 639-2 codes that designate a supported language.
const LANGUAGE_CODE_ALIASES = new Map([
    ["fre", "fr"],
    ["fra", "fr"],
    ["eng", "en"],
]);

function baseLanguage(value) {
    if (typeof value !== "string") return "";

    const base = value.trim().toLowerCase().split(/[-_]/, 1)[0];

    return LANGUAGE_CODE_ALIASES.get(base) ?? base;
}

// Returns the normalized language code for an imported source, or null when
// the metadata carries no language. MARC 21 and ISO 639-2 codes such as fre,
// fra and eng normalize to fr or en. Regional and script tags such as fr-FR or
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
