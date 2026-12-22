import { sql } from "#lib/server/pg.js";
import { logger } from "#lib/server/logger.js";

export const BM25_INDEX_NAME = "idx_hierarchical_content_nodes_bm25";
const TABLE_NAME = "hierarchical_content_nodes";

export async function reindexBm25() {
    const startedAt = performance.now();

    logger.info({ index: BM25_INDEX_NAME }, "Reindexing BM25 index concurrently");
    await sql.unsafe(`REINDEX INDEX CONCURRENTLY ${BM25_INDEX_NAME}`);

    const [info] = await sql`
        SELECT mutable,
               num_docs
          FROM paradedb.index_info(${BM25_INDEX_NAME}::regclass)
    `;

    const result = {
        index: BM25_INDEX_NAME,
        mutable: info.mutable,
        num_docs: Number(info.num_docs),
        duration_ms: Math.round(performance.now() - startedAt),
    };

    logger.info(result, "BM25 index reindexed");

    return result;
}

export async function findInvalidBm25Indexes() {
    return await sql`
        SELECT c.relname AS name
          FROM pg_index i
          JOIN pg_class c ON c.oid = i.indexrelid
         WHERE i.indrelid = ${TABLE_NAME}::regclass
           AND NOT i.indisvalid
    `.catch(() => []);
}
