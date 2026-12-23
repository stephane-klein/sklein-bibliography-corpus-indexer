export function parseLlmCacheEntry(text, { config, requestHash }) {
    let entry;

    try {
        entry = JSON.parse(text);
    } catch (error) {
        throw new Error(`Cached LLM response is not valid JSON: ${error.message}`, { cause: error });
    }

    if (
        !entry ||
        entry.provider !== config.provider ||
        entry.model !== config.model ||
        entry.reasoning_effort !== config.reasoning_effort ||
        entry.request_hash !== requestHash ||
        !entry.content ||
        typeof entry.content !== "object" ||
        Array.isArray(entry.content)
    ) {
        throw new Error("Cached LLM response does not match this request");
    }

    return entry;
}
