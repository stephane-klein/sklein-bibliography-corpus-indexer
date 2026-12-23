import { createHash } from "node:crypto";

// A video transcript prefixes its paragraphs with [mm:ss] markers. The marker
// is position metadata, not meaning, so it never reaches the embedding model.
const LEADING_TIMECODE = /^\s*\[(?:\d{1,3}:)?[0-5]?\d:[0-5]\d\]\s*/u;

const QUOTE_LABELS = new Map([
    ["exergue", "epigraph"],
    ["citation", "quotation"],
]);

const quotePrefixOf = (chunk) => {
    if (!chunk.quote_kind) return "";

    const label = QUOTE_LABELS.get(chunk.quote_kind) ?? "quotation";
    const attribution =
        typeof chunk.quote_attribution === "string" && chunk.quote_attribution.trim()
            ? chunk.quote_attribution.trim()
            : null;

    return attribution
        ? `Quoted passage (${label}, attributed to ${attribution}; not the document author):\n`
        : `Quoted passage (${label}, no attribution; not the document author):\n`;
};

// The webapp receives one string per chunk. The chunks hash must cover exactly
// those strings, so the binary header can prove the vectors were computed from
// the chunks stored in the sidecar.
export function embeddingTextOf(chunk) {
    return `${chunk.heading_path}\n\n${quotePrefixOf(chunk)}${chunk.text.replace(LEADING_TIMECODE, "")}`;
}

// JSON.stringify keeps the boundaries between inputs. A plain join would let
// two different chunk lists produce the same bytes.
export function hashEmbeddingInputs(chunks) {
    const inputs = chunks.map((chunk) => embeddingTextOf(chunk));

    return `sha256:${createHash("sha256").update(JSON.stringify(inputs)).digest("hex")}`;
}
