export const MAX_ARTIFACT_PREVIEW_BYTES = 1024 * 1024;

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export function buildArtifactPreview({ bytes, previewKind }) {
    let text;

    try {
        text = utf8Decoder.decode(bytes).replace(/^\uFEFF/, "");
    } catch {
        return { content: null, issue: "invalid_utf8", jsonInvalid: false };
    }

    if (previewKind !== "json") {
        return { content: text, issue: null, jsonInvalid: false };
    }

    try {
        return { content: JSON.stringify(JSON.parse(text), null, 2), issue: null, jsonInvalid: false };
    } catch {
        return { content: text, issue: null, jsonInvalid: true };
    }
}
