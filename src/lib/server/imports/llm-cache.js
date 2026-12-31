import { importObjectExists, readImportObjectText, writeImportObjectText } from "./cache.js";

const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

export function buildImportLlmCachePrefix(sourceSha256) {
    if (typeof sourceSha256 !== "string" || !/^sha256:[0-9a-f]{64}$/.test(sourceSha256)) {
        throw new Error("sourceSha256 must use the sha256:<hex> format");
    }

    return `cache/${sourceSha256.slice("sha256:".length)}/llm/`;
}

export function createImportLlmCache({
    sourceSha256,
    exists = importObjectExists,
    readText = readImportObjectText,
    writeText = writeImportObjectText,
} = {}) {
    const prefix = buildImportLlmCachePrefix(sourceSha256);

    return {
        prefix,
        async get(key) {
            const path = `${prefix}${key}.json`;

            if (!(await exists(path))) return undefined;

            const text = await readText(path);

            try {
                return JSON.parse(text);
            } catch (error) {
                throw new Error(`Cached LLM response is not valid JSON: ${error.message}`, { cause: error });
            }
        },
        async set(key, value) {
            await writeText(`${prefix}${key}.json`, `${JSON.stringify(value, null, 2)}\n`, {
                contentType: JSON_CONTENT_TYPE,
            });
        },
    };
}
