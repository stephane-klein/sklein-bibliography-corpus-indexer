const SUPPORTED_LANGUAGES = new Set(["fr", "en"]);

// Returns the normalized language code for an imported source, or null when
// the metadata carries no language. Regional and script tags such as fr-FR or
// en-US-Latn keep their primary subtag. Any other language fails here so the
// import stops before the paid stages run.
export function resolveImportLanguage(value) {
    if (typeof value !== "string") return null;

    const tag = value.trim();

    if (tag === "") return null;

    const base = tag.toLowerCase().split(/[-_]/, 1)[0];

    if (!SUPPORTED_LANGUAGES.has(base)) {
        throw new Error(`Unsupported source language "${tag}" (supported: fr, en)`);
    }

    return base;
}
