export function selectMarkdownSource({ markdownStage, markdownCleanStage }) {
    const cleaned = markdownCleanStage?.state === "succeeded";

    return {
        cleaned,
        prefix: cleaned ? markdownCleanStage.artifact_prefix : markdownStage.artifact_prefix,
        cacheKey: cleaned ? markdownCleanStage.cache_key : null,
    };
}
