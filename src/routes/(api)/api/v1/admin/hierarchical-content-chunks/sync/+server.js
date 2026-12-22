import { problem } from "#lib/server/problem.js";
import { logger } from "#lib/server/logger.js";
import { BM25_INDEX_NAME, findInvalidBm25Indexes, reindexBm25 } from "#lib/server/bm25-reindex.js";
import { requireAdminToken } from "../../_helpers.js";

export async function POST(event) {
    const authError = requireAdminToken(event);
    if (authError) return authError;

    try {
        const result = await reindexBm25();

        return Response.json({
            data: result,
            _links: {
                self: { href: "/api/v1/admin/hierarchical-content-nodes/reindex" },
            },
        });
    } catch (err) {
        // A failed REINDEX CONCURRENTLY may leave an invalid _ccnew index behind.
        const invalidIndexes = await findInvalidBm25Indexes();
        const recovery = invalidIndexes.length
            ? ` Invalid indexes left behind: ${invalidIndexes.map((row) => row.name).join(", ")}. Drop them, then retry.`
            : "";

        logger.error({ err, index: BM25_INDEX_NAME, invalidIndexes }, "Failed to reindex BM25 index");

        return problem(500, `Failed to reindex ${BM25_INDEX_NAME}: ${err.message}.${recovery}`, event.request.url);
    }
}
