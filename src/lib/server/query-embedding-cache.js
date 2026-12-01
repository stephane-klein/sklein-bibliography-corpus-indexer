import { createHash } from "node:crypto";
import { sql } from "#lib/server/pg.js";

// The cache only stores query vectors, so the key never carries an input type.
// Building the key from the normalized text keeps `Paris` and `  Paris ` on the
// same entry while preserving the case, which can change the meaning.
export function buildQueryEmbeddingKey(query, info) {
    const normalized = query.normalize("NFC").replaceAll("\u0000", "").replace(/\s+/gu, " ").trim();

    return {
        query_hash: `sha256:${createHash("sha256").update(normalized).digest("hex")}`,
        embedding_provider: info.provider,
        embedding_model: info.query_model,
        embedding_dimension: info.dimension,
    };
}

function keyId(key) {
    return `${key.query_hash}|${key.embedding_provider}|${key.embedding_model}|${key.embedding_dimension}`;
}

export function queryEmbeddingKeyId(key) {
    return keyId(key);
}

// One stored function for the whole batch: the MCP vectorize() tool resolves up
// to 8 texts at once, and a per-text UPDATE would cost 8 round-trips.
export async function readQueryEmbeddings(keys) {
    if (keys.length === 0) return new Map();

    const [row] = await sql.unsafe(`SELECT get_query_embeddings(_keys => $1::jsonb) AS data`, [sql.json(keys)]);

    return new Map(row.data.map((entry) => [keyId(entry), JSON.parse(entry.embedding)]));
}

// `postgres.js` does not know the `vector` type, so the column comes back as
// text like "[0.1,0.2,...]". JSON.parse turns it into a number array.
export async function readQueryEmbedding(key) {
    return (await readQueryEmbeddings([key])).get(keyId(key)) ?? null;
}

export async function writeQueryEmbeddings(rows) {
    if (rows.length === 0) return;

    await sql.unsafe(`SELECT put_query_embeddings(_rows => $1::jsonb)`, [
        sql.json(rows.map(({ key, embedding }) => ({ ...key, embedding: JSON.stringify(embedding) }))),
    ]);
}

// A concurrent search may insert the same key between the miss and this write.
// DO NOTHING keeps the existing row, and the caller still uses its own vector.
export async function writeQueryEmbedding(key, embedding) {
    await writeQueryEmbeddings([{ key, embedding }]);
}
